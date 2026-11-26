// POST /api/geocode — geocoding of IAM addresses, on the server only (keys GEOAPIFY_API_KEY / HERE_API_KEY
// never reach the browser).
//   { action: 'CONNECT_BATCH', refs }  → positions of the addresses of these Connect tickets (5 max per call),
//                                        kept in connectReferentiel/positions for the map
// Answers of the geocoders are remembered (geocodeCache): the same question is never paid twice.
import { requireStaff, json, handleError, HttpError } from './_lib/http.js';
import { adminDb } from './_lib/admin.js';
import { allClassifiedTickets } from './_lib/connect.js';
import { eligibilityLayers } from './_lib/kmz.js';
import { addressHash, loadPositions, savePositions } from './_lib/positions.js';
import { resolveAddress } from './_lib/resolveAddress.js';
import { GeocodeError, geocoderConfigured } from './_lib/geocoder.js';
import type { GeoPosition } from '../src/domain/connect/payload.js';
import type { Sector, User } from '../src/types/index.js';

export const maxDuration = 60;
const BATCH = 5;

async function connectBatch(user: User, body: any) {
  if (!geocoderConfigured()) throw new HttpError(503, 'Géocodage indisponible : aucune clé configurée sur le serveur.');
  const refs: string[] = Array.isArray(body.refs) ? body.refs.map(String).slice(0, BATCH) : [];
  if (!refs.length) throw new HttpError(400, 'Aucun ticket.');

  // Only tickets visible to the user (manager: all; orienteur: his sectors)
  const sectors = (await adminDb().collection('sectors').get()).docs.map(d => d.data() as Sector);
  const scope = user.role === 'MANAGER' ? null : sectors.filter(s => (user.sectorIds || []).includes(s.id) && s.connectName).map(s => s.connectName!);
  const tickets = await allClassifiedTickets();
  const wanted = tickets.filter(t => refs.includes(t.ref) && (scope === null || (t.secteur && scope.includes(t.secteur))));

  const [{ refs: areaRefs }, known] = await Promise.all([eligibilityLayers(), loadPositions()]);
  const add: Record<string, GeoPosition> = {};
  const results: { ref: string; geo: GeoPosition }[] = [];
  let stopped: string | null = null;
  for (const t of wanted) {
    const h = addressHash(t.adresse);
    if (known[h] || add[h]) {
      results.push({ ref: t.ref, geo: known[h] ?? add[h] });
      continue;
    }
    try {
      const res = await resolveAddress(t.adresse, areaRefs);
      const at = new Date().toISOString();
      const geo: GeoPosition = res.r
        ? {
            found: true, lat: res.r.position.lat, lng: res.r.position.lng,
            precision: res.r.resultType === 'houseNumber' ? 'numero' : res.r.resultType === 'place' ? 'lieu' : 'rue',
            confidence: res.r.queryScore, label: res.r.label, provider: res.r.provider ?? null, why: res.why, refDc: res.refDc, at,
          }
        : { found: false, refDc: res.refDc, at };
      add[h] = geo;
      results.push({ ref: t.ref, geo });
    } catch (e) {
      // Refused key or exceeded quota: stop cleanly, what is done is kept
      if (e instanceof GeocodeError) {
        stopped = e.message;
        break;
      }
      throw e;
    }
  }
  if (Object.keys(add).length) await savePositions(add);
  return { results, stopped };
}

export async function POST(request: Request): Promise<Response> {
  try {
    const user = await requireStaff(request);
    const body = await request.json().catch(() => ({}));
    switch (body.action) {
      case 'CONNECT_BATCH': return json(await connectBatch(user, body));
      default: throw new HttpError(400, 'Action inconnue.');
    }
  } catch (err) {
    return handleError(err);
  }
}
