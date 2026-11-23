import React, { useEffect, useMemo } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { CircleMarker, MapContainer, Popup, TileLayer, useMap } from 'react-leaflet';
import { sectorColor } from '../../domain/connect/colors';
import type { ConnectRow } from '../../domain/connect/payload';

interface Bubble {
  key: string;
  lat: number;
  lng: number;
  niveau: 'quartier' | 'arrondissement';
  quartier: string;
  commune: string;
  secteur: string | null;
  tickets: ConnectRow[];
}

function FitTo({ points, fitKey }: { points: [number, number][]; fitKey: string }) {
  const map = useMap();
  // The map is created during layout: Leaflet must re-read the real size of its container
  useEffect(() => {
    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(map.getContainer());
    return () => ro.disconnect();
  }, [map]);
  useEffect(() => {
    if (!points.length) return;
    const t = setTimeout(() => {
      map.invalidateSize();
      map.fitBounds(L.latLngBounds(points).pad(0.08), { maxZoom: 15, animate: false });
    }, 50);
    return () => clearTimeout(t);
    // Re-frame only when the scope (DC / sector) changes, not on every filter
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey, map, points.length > 0]);
  return null;
}

/**
 * One bubble per quartier, at its centre computed from the IAM KMZ: size = number of tickets, color =
 * true sector. A quartier missing from the KMZ is placed at the centre of its arrondissement (dashed
 * outline, "position approximative"). Tickets with an exact Connect GPS position are shown as points.
 */
export const SectorMap: React.FC<{
  tickets: ConnectRow[];
  fitKey: string;
  onPickQuartier: (quartier: string) => void;
  onReassignZone: (tickets: ConnectRow[]) => void;
}> = ({ tickets, fitKey, onPickQuartier, onReassignZone }) => {
  const bubbles = useMemo(() => {
    const m = new Map<string, Bubble>();
    for (const t of tickets) {
      if (!t.loc || t.gps || t.geo?.found) continue;
      const key = `${t.loc.niveau}|${t.loc.commune}|${t.loc.niveau === 'quartier' ? t.loc.quartier : ''}|${t.secteur ?? ''}`;
      const b = m.get(key) ?? {
        key, lat: t.loc.lat, lng: t.loc.lng, niveau: t.loc.niveau,
        quartier: t.loc.niveau === 'quartier' ? t.loc.quartier : '(quartiers hors KMZ)', commune: t.loc.commune, secteur: t.secteur, tickets: [],
      };
      b.tickets.push(t);
      m.set(key, b);
    }
    return [...m.values()].sort((a, b) => b.tickets.length - a.tickets.length);
  }, [tickets]);
  const exact = tickets.filter(t => t.gps);
  const geocoded = tickets.filter(t => !t.gps && t.geo?.found);
  const unplaced = tickets.filter(t => !t.loc && !t.gps && !t.geo?.found).length;
  const max = Math.max(1, ...bubbles.map(b => b.tickets.length));
  const points = useMemo<[number, number][]>(
    () => [
      ...bubbles.map(b => [b.lat, b.lng] as [number, number]),
      ...exact.map(t => [t.gps!.lat, t.gps!.lng] as [number, number]),
      ...geocoded.map(t => t.geo!.found ? [t.geo!.lat, t.geo!.lng] as [number, number] : [0, 0] as [number, number]),
    ],
    [bubbles, exact, geocoded],
  );

  return (
    <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden flex flex-col">
      <MapContainer center={[33.57, -7.58]} zoom={11} preferCanvas className="h-[420px] lg:h-[560px] w-full z-0">
        <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" maxZoom={19} />
        <FitTo points={points} fitKey={fitKey} />
        {bubbles.map(b => {
          const prod = b.tickets.filter(t => t.activite === 'Production').length;
          const enCours = b.tickets.filter(t => t.etat === 'en cours').length;
          const litige = b.tickets.filter(t => t.etat === 'litige').length;
          const zones = new Set(b.tickets.map(t => t.zone));
          return (
            <CircleMarker
              key={b.key}
              center={[b.lat, b.lng]}
              radius={5 + 22 * Math.sqrt(b.tickets.length / max)}
              pathOptions={{
                color: b.niveau === 'quartier' ? '#ffffff' : sectorColor(b.secteur),
                weight: b.niveau === 'quartier' ? 1.2 : 2,
                dashArray: b.niveau === 'quartier' ? undefined : '4 3',
                fillColor: sectorColor(b.secteur),
                fillOpacity: b.niveau === 'quartier' ? 0.75 : 0.25,
              }}
            >
              <Popup>
                <div className="text-xs space-y-1 min-w-48">
                  <div className="text-sm font-bold text-slate-900">{b.quartier}</div>
                  <div className="text-slate-500">{b.commune}</div>
                  <div className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full" style={{ background: sectorColor(b.secteur) }} />{b.secteur ?? 'Secteur non classé'}</div>
                  <div><b>{b.tickets.length}</b> tickets · {prod} Production · {b.tickets.length - prod} SAV</div>
                  <div>{enCours} en cours · {litige} litige</div>
                  {b.niveau === 'arrondissement' && <div className="text-amber-700">Position approximative : centre de l’arrondissement.</div>}
                  {b.niveau === 'quartier' && (
                    <div className="flex flex-col gap-1.5 pt-1">
                      <button type="button" className="text-left font-semibold text-brand-navy-700 hover:underline" onClick={() => onPickQuartier(b.quartier)}>Voir ces tickets dans la liste</button>
                      {zones.size === 1
                        ? <button type="button" className="self-start px-2.5 py-1 rounded-lg bg-brand-navy-900 text-white font-bold" onClick={() => onReassignZone(b.tickets)}>Réaffecter ce quartier</button>
                        : <span className="text-slate-500">Choisissez une DC pour réaffecter ce quartier.</span>}
                    </div>
                  )}
                </div>
              </Popup>
            </CircleMarker>
          );
        })}
        {geocoded.map(t => {
          const g = t.geo!;
          if (!g.found) return null;
          const precise = g.precision === 'numero';
          return (
            <CircleMarker key={`geo-${t.ref}`} center={[g.lat, g.lng]} radius={precise ? 5 : 4}
              pathOptions={{ color: precise ? '#ffffff' : sectorColor(t.secteur), weight: precise ? 1 : 1.5, dashArray: precise ? undefined : '2 2', fillColor: sectorColor(t.secteur), fillOpacity: precise ? 1 : 0.35 }}>
              <Popup>
                <div className="text-xs space-y-0.5">
                  <div className="font-bold">{t.ref} · {t.activite === 'SAV' ? 'SAV' : 'NA'}</div>
                  <div>{t.statut} · {t.secteur ?? 'Non classé'}</div>
                  <div className="text-slate-600">{g.label}</div>
                  <div className="text-slate-500">{precise ? 'Adresse vérifiée (numéro, voie, zone)' : g.why ?? (g.precision === 'lieu' ? 'Position du lieu nommé' : 'Position au niveau de la rue')} · {g.provider}</div>
                </div>
              </Popup>
            </CircleMarker>
          );
        })}
        {exact.map(t => (
          <CircleMarker key={`gps-${t.ref}`} center={[t.gps!.lat, t.gps!.lng]} radius={4}
            pathOptions={{ color: '#ffffff', weight: 1, fillColor: sectorColor(t.secteur), fillOpacity: 1 }}>
            <Popup>
              <div className="text-xs space-y-0.5">
                <div className="font-bold">{t.ref}</div>
                <div>{t.statut} · {t.secteur ?? 'Non classé'}</div>
                <div className="text-slate-500">Position GPS fournie par Connect</div>
              </div>
            </Popup>
          </CircleMarker>
        ))}
      </MapContainer>
      <div className="px-3 py-2 text-[11px] text-slate-500 border-t border-slate-100">
        Une bulle = un quartier (centre issu du KMZ IAM), taille = nombre de tickets ; contour pointillé = position approximative.
        {exact.length > 0 && ` ${exact.length} ticket(s) à leur position GPS Connect.`}
        {geocoded.length > 0 && ` ${geocoded.length} adresse(s) géocodée(s) : point plein = numéro vérifié, point pointillé = rue ou lieu.`}
        {unplaced > 0 && ` ${unplaced.toLocaleString('fr-FR')} ticket(s) sans position (adresse illisible ou arrondissement inconnu).`}
      </div>
    </div>
  );
};
