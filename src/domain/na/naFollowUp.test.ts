import { describe, expect, it } from 'vitest';
import {
  cableByMode, cableTotal, canTake, emptyFollowUp, litigeMotif, litigeState, nfErrors, nfWarnings, receptionSheet,
  type NfReport,
} from './naFollowUp';

const team = { id: 't1', name: 'RAFIQ' };
const base = (over: Partial<NfReport> = {}): NfReport => ({
  type: 'sortie_pco', cableBranchement: null, sro: 'OCCAS18-ZO-SP41', pco: 'AS 422', compteurDepart: 907, compteurArrivee: 645,
  capaciteCable: 16, articles: { cond_pco: 257, pco8: 1, deriv8: 1 }, gpsPco: null, gpsDerivation: null, gpsSplitter: null,
  date: '2026-11-25', comment: '', ...over,
});

describe('NF NA', () => {
  it('sortie PCO complète : valide', () => {
    expect(nfErrors(base(), { cablage: team, realisable: null })).toEqual([]);
    expect(cableTotal(base())).toBe(262);
    expect(cableByMode(base())).toBe(257);
    expect(nfWarnings(base())).toEqual([]);
  });

  it('sortie PCO : SRO, PCO, compteur, mètres par mode, capacité et équipe câblage obligatoires', () => {
    const e = nfErrors(base({ sro: '', pco: '', compteurDepart: null, articles: {}, capaciteCable: null }), { cablage: null, realisable: team });
    expect(e).toHaveLength(6);
  });

  it('réalisable : longueur du câble de branchement obligatoire (inventaire)', () => {
    const r = base({ type: 'realisable', sro: '', pco: '', compteurDepart: null, compteurArrivee: null, articles: {}, capaciteCable: null });
    expect(nfErrors(r, { cablage: null, realisable: team })).toEqual(['Réalisable : longueur du câble de branchement obligatoire.']);
    expect(nfErrors({ ...r, cableBranchement: 35 }, { cablage: null, realisable: team })).toEqual([]);
  });

  it('écart compteur / modes de pose signalé sans bloquer', () => {
    expect(nfWarnings(base({ articles: { cond_pco: 100 } }))).toHaveLength(1);
  });

  it('quantité négative ou article inconnu refusés', () => {
    const e = nfErrors(base({ articles: { cond_pco: 40, facade: -3, xyz: 1 } }), { cablage: team, realisable: null });
    expect(e).toEqual(['Quantité invalide pour Câble en façade.', 'Article inconnu : xyz.']);
  });
});

describe('litiges NA', () => {
  const now = new Date('2026-11-25T12:00:00+01:00');
  it('état selon l’action et le délai', () => {
    expect(litigeState(null, now)).toBe('sans_action');
    expect(litigeState({ kind: 'recyclage', comment: 'x', dueDate: null, by: 'a', at: '2026-11-24T12:00:00+01:00' }, now)).toBe('en_attente_iam');
    expect(litigeState({ kind: 'annulation', comment: 'x', dueDate: null, by: 'a', at: '2026-11-23T11:00:00+01:00' }, now)).toBe('iam_sans_reponse');
    expect(litigeState({ kind: 'traitement', comment: 'x', dueDate: '2026-11-26', by: 'a', at: '2026-11-20T10:00:00+01:00' }, now)).toBe('en_traitement');
    expect(litigeState({ kind: 'traitement', comment: 'x', dueDate: '2026-11-24', by: 'a', at: '2026-11-20T10:00:00+01:00' }, now)).toBe('traitement_retard');
  });
  it('motif : débrief IAM, puis motif OC, puis échec qualification', () => {
    expect(litigeMotif({ debrief: 'PCO Saturé', motifOC: 'x' })).toBe('PCO Saturé');
    expect(litigeMotif({ debrief: '', motifOC: 'Client injoignable' })).toBe('Client injoignable');
    expect(litigeMotif({ statut: 'Traitement IAM Qualification NOK' })).toBe('Échec qualification');
  });
});

describe('équipes et export', () => {
  it('compétences', () => {
    expect(canTake(['cablage'], 'realisable')).toBe(false);
    expect(canTake(['cablage', 'realisable'], 'realisable')).toBe(true);
    expect(canTake(undefined, 'cablage')).toBe(true);
  });
  it('feuille de réception au format AVANCEMENT GLOBAL', () => {
    const f = { ...emptyFollowUp('101372477'), cablage: team, realisable: { id: 't2', name: 'MOUHA' }, nf: base({ articles: { cond_pco: 257, tube_montee: 1 } }) };
    const sheet = receptionSheet([{ ref: '101372477', secteur: 'FIDA', dc: 'AIN CHOK EL FIDA', adresse: 'x', followUp: f }, { ref: 'sans-nf', secteur: null, dc: '', adresse: '', followUp: emptyFollowUp('sans-nf') }]);
    expect(sheet).toHaveLength(3); // 2 header rows + the NF ticket only
    const [h, , row] = sheet;
    expect(row[h.indexOf('TYPE D\'INTERVENTION')]).toBe('sortie_pco');
    expect(row[h.indexOf('CHEF D\'EQUIPE')]).toBe('RAFIQ + MOUHA');
    expect(row[h.indexOf('DATE')]).toBe('25/11/2026');
    expect(row[h.indexOf('TOTAL DE CABLE')]).toBe(262);
    expect(row[h.indexOf('1CF11')]).toBe(257);
    expect(row[h.indexOf('4CC16')]).toBe(1);
    expect(row[h.indexOf('6CC1')]).toBe(1);
  });
});
