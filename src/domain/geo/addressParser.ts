// Ported from the validated prototype (integration-kit/reference/geocodage-eligibilite/services/addressParser.ts).
/**
 * Lecture des adresses au format IAM / registre :
 *   « CASA ANFA ,CASABLANCA SIDI BELYOUT ,Quartier Gauthier ,Rue Taha Houcine ,Numéro 12 »
 *   = province, arrondissement, quartier, voie, numéro.
 * Envoyé tel quel, ce bloc trompe les géocodeurs (« CASA ANFA » → café « Casa Anfa »).
 * On le découpe pour interroger le géocodeur champ par champ.
 */

export interface ParsedAddress {
  houseNumber: string | null;
  street: string | null;
  /** Autre nom de la voie quand le fichier en donne deux (« Bd X 0067 - Bd Y »). */
  streetAlt: string | null;
  district: string | null;
  arrondissement: string | null;
  /** Complément sans numéro exploitable (ex. « Immeuble B Living »). */
  extra: string | null;
  /** Arrondissement tel qu'écrit dans le fichier (« CASABLANCA AIN CHOK »), même libellé que COMMUNE dans le KMZ IAM. */
  commune: string;
  /** Ville à interroger, déduite de l'arrondissement (« CASABLANCA AIN CHOK » → Casablanca, « MOHAMMEDIA » → Mohammedia). */
  city: string;
}

export const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/**
 * Localities around Casablanca that are not Casablanca (Mohammedia sector, Benslimane province), with the
 * spellings the geocoders use. An address there is never placed in Casablanca: a result is kept only if its
 * label names the locality (manager's report of 2026-12-03: a Mohammedia residence placed at Sidi Othman).
 */
export const OUTSKIRTS: { city: string; aliases: string[] }[] = [
  { city: 'Mohammedia', aliases: ['mohammedia', 'mohammadia', 'mohamedia', 'mohammedya', 'fedala'] },
  { city: 'Ain Harrouda', aliases: ['ain harrouda', 'ain harouda', 'harrouda'] },
  { city: 'Ech Challalate', aliases: ['challalate', 'chellalate', 'chellalat', 'challalat', 'echellalat'] },
  { city: 'Bni Yakhlef', aliases: ['bni yakhlef', 'beni yakhlef', 'bni yakhlf'] },
  { city: 'El Mansouria', aliases: ['mansouria', 'mansouriya', 'mansoria'] },
  { city: 'Sidi Moussa El Majdoub', aliases: ['majdoub', 'sidi moussa el majdoub'] },
  { city: 'Benslimane', aliases: ['benslimane', 'ben slimane'] },
];
const words = (s: string) => ` ${fold(s).replace(/[^a-z0-9]+/g, ' ').trim()} `;
/** The outskirts locality named in a text (the most precise one first: a commune before its province). */
export function outskirtsOf(text: string): { city: string; aliases: string[] } | null {
  const w = words(text);
  return OUTSKIRTS.find(o => o.city !== 'Benslimane' && o.aliases.some(a => w.includes(` ${a} `)))
    ?? OUTSKIRTS.find(o => o.aliases.some(a => w.includes(` ${a} `))) ?? null;
}
/** Does a geocoder label name this city (all its spellings)? */
export function labelNamesCity(label: string, city: string): boolean {
  const o = OUTSKIRTS.find(x => x.city === city);
  const w = words(label);
  return (o ? o.aliases : [fold(city).replace(/[^a-z0-9]+/g, ' ').trim()]).some(a => w.includes(` ${a} `));
}

/** « Derb Korea 00008 - Derb Korea » → ["Derb Korea", "Derb Korea"] ; retire les codes numériques. */
function splitCoded(s: string): [string | null, string | null] {
  const clean = (x: string) => x.replace(/\s+\d{3,}\s*$/, '').replace(/\s+/g, ' ').trim() || null;
  const m = /^(.*?)\s+\d{3,}\s*-\s*(.*)$/.exec(s);
  if (m) {
    const a = clean(m[1]);
    const b = clean(m[2]);
    return [a, b && a && fold(a) === fold(b) ? null : b];
  }
  return [clean(s), null];
}

const STREET_TYPE = /^(rue|bd|boulevard|avenue|av|impasse|place|route|allée|allee|zenkat)\b/i;

/** Voie ou quartier qui désigne un lieu nommé plutôt qu'une rue (lotissement, résidence, immeuble…). */
export const isPlaceName = (s: string | null | undefined) =>
  Boolean(s && /^(lot|lotissement|r[ée]s|r[ée]sidence|imm|immeuble|gh|groupe|bloc|riad|cit[ée]|complexe|projet|habitation|domaine|jardins?|les jardins)\b/i.test(s.trim()));

const isUnknownStreet = (s: string) => /^(voie|rue)\s+inconnue$/i.test(s.trim()) || /^(-|néant|neant|n\/a)$/i.test(s.trim());

export function parseStructuredAddress(raw: string): ParsedAddress | null {
  let parts = raw.split(',').map((p) => p.replace(/\s+/g, ' ').trim());
  // A town added after the IAM block (« …,Numéro 23, Mohammedia ») or empty pieces: ignored when they only
  // repeat the province / commune
  if (parts.length > 5) {
    const head = fold(`${parts[0]} ${parts[1]}`);
    const extra = parts.slice(5);
    if (extra.every(x => !x || head.includes(fold(x)) || /^(casablanca|maroc|morocco)$/i.test(x))) parts = parts.slice(0, 5);
  }
  if (parts.length !== 5) return null;
  const [province, commune, quartier, voie, numero] = parts;
  // Format IAM : province et arrondissement en majuscules (« CASA ANFA », « MOHAMMEDIA », « BENI MELLAL »…),
  // ou complément commençant par Numéro / Etage / Porte / Bât / Imm.
  const upper = (s: string) => /^[A-Z0-9'’ .-]+$/.test(s.replace(/^province\s+/i, ''));
  const complement = /^(num[ée]ro|n[°º]|etage|étage|porte|bat|bât|imm|appt?)\b/i.test(numero) || numero === '';
  if (!(upper(province) && upper(commune)) && !complement) return null;

  const arrondissement = commune.replace(/^casablanca\s+/i, '').trim() || null;
  const [district] = splitCoded(quartier);
  let street: string | null = null;
  let streetAlt: string | null = null;
  if (voie && !isUnknownStreet(voie)) [street, streetAlt] = splitCoded(voie);
  // « Rue Mohamed Bahi Ex C.Laurin » : nom actuel + ancien nom (souvent encore utilisé par les cartes).
  const ex = street ? /^(.*?)\s+ex\.?\s+(.+)$/i.exec(street) : null;
  if (ex) {
    street = ex[1].trim();
    const old = ex[2].trim();
    const type = /^(\S+)\s/.exec(street)?.[1];
    streetAlt ??= STREET_TYPE.test(old) || !type ? old : `${type} ${old}`;
  }

  const numText = numero.replace(/^num[ée]ro\s*/i, '').trim();
  // « 12 », « 05 », « NR 28 », « N° 3 », « 273ET2AP3 » → numéro en tête ; « rue21n89 » → non exploitable.
  const m = /^(?:n[°º]|nr|no)?\.?\s*0*(\d{1,4})(?!\d)/i.exec(numText);
  const houseNumber = m ? m[1] : null;
  const extra = !houseNumber && numText ? numText : null;

  const title = (s: string) => s.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase());
  // Outskirts (Mohammedia sector, Benslimane): their own town, even in the Casablanca prefecture (Aïn Harrouda)
  const city = outskirtsOf(commune)?.city
    ?? (/^casablanca\b/i.test(commune) || /^(province\s+)?casa\b/i.test(province) ? 'Casablanca' : title(commune));
  return { houseNumber, street, streetAlt, district, arrondissement, extra, commune, city };
}

const GENERIC = new Set([
  'rue', 'bd', 'boulevard', 'avenue', 'av', 'zenkat', 'znqt', 'derb', 'impasse', 'imp', 'allee', 'place', 'route', 'lot',
  'lotissement', 'de', 'du', 'des', 'la', 'le', 'les', 'el', 'al', 'ibn', 'ibnou', 'bnou', 'ben', 'bin', 'abou', 'abu', 'sidi', 'moulay', 'my',
  // Types de lieux : « Douar Bradaa » ne doit pas correspondre à « Douar Beyadat » sur le seul mot « douar ».
  'douar', 'hay', 'quartier', 'cite', 'residence', 'res', 'secteur', 'tranche', 'bloc', 'imm', 'immeuble', 'gh', 'groupe', 'zone',
  'ex', 'nouveau', 'nouvelle', 'ancien', 'ancienne',
]);

const ROMAN: Record<string, string> = { ii: '2', iii: '3', iv: '4', v: '5', vi: '6', vii: '7', viii: '8', ix: '9', x: '10', xi: '11' };

function tokens(s: string): string[] {
  return fold(s).replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((t) => t && !GENERIC.has(t)).map((t) => ROMAN[t] ?? t);
}

/**
 * La voie renvoyée par le géocodeur correspond-elle à la voie demandée ?
 * Tolère les variantes d'orthographe (préfixe de 4 lettres) ; les rues numérotées doivent avoir le même numéro.
 */
export function streetMatches(wanted: string, got: string | null | undefined): boolean {
  if (!got) return false;
  const w = tokens(wanted);
  const g = tokens(got);
  if (!w.length) return fold(got).includes(fold(wanted).trim());
  const hit = (t: string) => g.some((x) => (/^\d+$/.test(t) ? x === t : x === t || (t.length >= 4 && x.length >= 4 && x.slice(0, 4) === t.slice(0, 4))));
  const nums = w.filter((t) => /^\d+$/.test(t));
  if (nums.length && !nums.every(hit)) return false;
  const words = w.filter((t) => !/^\d+$/.test(t));
  if (!words.length) return true;
  return words.filter(hit).length / words.length >= 0.5;
}

const PLACE_GENERIC = new Set([
  'residence', 'res', 'imm', 'immeuble', 'gh', 'groupe', 'bloc', 'cite', 'complexe', 'projet', 'habitation', 'domaine',
  'jardin', 'jardins', 'riad', 'hay', 'quartier',
]);

/**
 * Le lieu renvoyé correspond-il au lieu demandé ? Plus strict que pour une rue : tous les mots distinctifs
 * (et tous les numéros) doivent être présents — « Résidence Anfa Living » ≠ « résidence Anfa ».
 */
export function placeMatches(wanted: string, got: string | null | undefined): boolean {
  if (!got) return false;
  const w = tokens(wanted).filter((t) => !PLACE_GENERIC.has(t));
  const g = tokens(got);
  if (!w.length) return streetMatches(wanted, got);
  const hit = (t: string) => g.some((x) => (/^\d+$/.test(t) ? x === t : x === t || (t.length >= 5 && x.length >= 5 && x.slice(0, 5) === t.slice(0, 5))));
  return w.every(hit);
}
