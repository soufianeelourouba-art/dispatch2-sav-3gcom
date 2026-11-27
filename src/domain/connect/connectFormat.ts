// Connect "suivi FTTH" export, two formats:
// - until 2026-11-26: one sheet "Commandes", SAV and NA mixed (columns "Réf commande", "Type", "Statut"…);
// - from 2026-11-27: two sheets "RACC" (NA) and "SAV", columns renamed ("Référence opérateur", "Workflow",
//   "État du dossier"…), no "État de l'intervention" nor "% Avancement".
// Every row is brought back to the first format here, so the rest of the application reads one format only.
// The mapping was checked on the tickets present in both exports (09/11 → 23/11/2026).

/** Marker set on the rows that come from the new format (the tracking state is read differently). */
export const CONNECT_FORMAT_KEY = 'Format Connect';
export const CONNECT_FORMAT_2 = '2026-11';

export const isNewConnectRow = (r: Record<string, unknown>) => 'État du dossier' in r && 'Workflow' in r;

const s = (v: unknown) => String(v ?? '').trim();

/** Generic values of "Motif envoyé à WimTech" that are not a reason (the result sent, not why). */
const NOT_A_REASON = /^(r[ée]alisable|sav trait[ée]|sav suspendu|ok \(installation cpe\))$/i;

export function normalizeConnectRow(r: Record<string, string>): Record<string, string> {
  if (!isNewConnectRow(r)) return r;
  const motifWimTech = s(r['Motif envoyé à WimTech']);
  const refus = s(r['Motif du refus de qualification']);
  const cloture = s(r['Date clôture intervention']);
  return {
    'Réf commande': s(r['Référence opérateur']),
    'Réf CFlows': s(r['Référence Connect']),
    'ID ligne': s(r['Identifiant de ligne du client']),
    'Date réception commande': s(r['Date de réception dans Connect']),
    Type: s(r['Workflow']),
    Statut: s(r['État du dossier']),
    'Étape en cours': s(r['Étape en cours']),
    Opérateur: s(r['Opérateur']),
    SRO: s(r['SRO']),
    PCO: s(r['Nom du PCO']),
    Adresse: s(r['Adresse']),
    'Direction Régionale': s(r['Direction Régionale']),
    'Direction Commerciale': s(r['Direction Commerciale']),
    Secteur: s(r['Secteur']),
    Technicien: s(r['Technicien']),
    'Débrief intervention': s(r['Résultat Terrain']),
    // The reason of the failure: refusal of qualification first, then the reason sent to WimTech
    'Motif OC': refus || (NOT_A_REASON.test(motifWimTech) ? '' : motifWimTech),
    // Position of the client's socket given by Connect (never computed)
    'GPS (lat, lng)': s(r['Position GPS de la PTO']),
    'Date planification entreprise': s(r["Date planifiée de l'intervention"]),
    'Date début intervention': s(r['Démarrage intervention technicien']),
    'Date clôture intervention': cloture,
    // Old column: "Clôturée" exactly when the intervention closing date is filled (3 878 / 3 878 SAV tickets)
    "État de l'intervention": cloture ? 'Clôturée' : '',
    'En attente chez': s(r['En attente chez']),
    'En attente depuis (jours)': s(r['En attente depuis (jours)']),
    'Point bloquant (statut)': s(r['Point bloquant (statut)']),
    'Point bloquant (en attente chez)': s(r['Point bloquant (en attente chez)']),
    '% Avancement': '',
    // New information, kept as is
    'Nature du problème': s(r['Nature du problème']),
    'Motif du refus de qualification': refus,
    "Type d'opération": s(r["Type d'opération"]),
    'Délai total (jours)': s(r['Délai total (jours)']),
    [CONNECT_FORMAT_KEY]: CONNECT_FORMAT_2,
  };
}

/** All the ticket rows of a workbook (every sheet that is a Connect export), in one format. */
export function connectWorkbookRows(sheets: Record<string, string>[][]): Record<string, string>[] {
  return sheets.flat().map(normalizeConnectRow);
}
