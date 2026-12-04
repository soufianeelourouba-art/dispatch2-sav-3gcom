import { describe, expect, it } from 'vitest';
import {
  activeBlocage, articleQuantities, cableTotal, naCategorie, canTake, emptyFollowUp, lineLength, litigeMotif, litigeState, nfErrors, nfWarnings, receptionSheet,
  type CableLine, type NfReport,
} from './naFollowUp';
import { casaDay, orienteurActivity, teamActivity } from './activity';

const team = { id: 't1', name: 'RAFIQ' };
const line = (over: Partial<CableLine> = {}): CableLine => ({ pose: 'conduite', conduite: 'pco', capacite: 16, compteurDepart: 907, compteurArrivee: 645, longueur: 0, ...over });
const base = (over: Partial<NfReport> = {}): NfReport => ({
  type: 'sortie_pco', cableBranchement: null, sro: 'OCCAS18-ZO-SP41', pco: 'AS 422', cables: [line()],
  articles: { pco8: 1, deriv8: 1 }, gpsPco: null, gpsDerivation: null, gpsSplitter: null, date: '2026-11-25', comment: '', ...over,
});

describe('NF NA', () => {
  it('sortie PCO complète : valide, longueur au compteur', () => {
    expect(nfErrors(base(), { cablage: team, realisable: null })).toEqual([]);
    expect(lineLength(line())).toBe(262);
    expect(cableTotal(base())).toBe(262);
  });

  it('plusieurs câbles sur un même ticket, additionnés par ligne du bordereau', () => {
    const r = base({ cables: [line(), line({ pose: 'facade', conduite: null, capacite: 64, compteurDepart: null, compteurArrivee: null, longueur: 57 }), line({ conduite: 'trs', compteurDepart: null, compteurArrivee: null, longueur: 40 })] });
    expect(nfErrors(r, { cablage: team, realisable: null })).toEqual([]);
    expect(cableTotal(r)).toBe(359);
    expect(articleQuantities(r)).toMatchObject({ cond_pco: 262, cond_trs: 40, facade: 57, pco8: 1 });
  });

  it('sortie PCO : SRO, PCO, au moins un câble et équipe câblage obligatoires', () => {
    expect(nfErrors(base({ sro: '', pco: '', cables: [] }), { cablage: null, realisable: team })).toHaveLength(4);
  });

  it('câble incomplet : conduite sans type, capacité ou longueur manquante', () => {
    const e = nfErrors(base({ cables: [line({ conduite: null, capacite: 0, compteurDepart: null, compteurArrivee: null, longueur: 0 })] }), { cablage: team, realisable: null });
    expect(e).toEqual(['Câble 1 : type de conduite manquant (PCO, TRS, 64 FO).', 'Câble 1 : capacité manquante.', 'Câble 1 : longueur manquante.']);
  });

  it('réalisable : longueur du câble de branchement obligatoire (inventaire)', () => {
    const r = base({ type: 'realisable', sro: '', pco: '', cables: [], articles: {} });
    expect(nfErrors(r, { cablage: null, realisable: team })).toEqual(['Réalisable : longueur du câble de branchement obligatoire.']);
    expect(nfErrors({ ...r, cableBranchement: 35 }, { cablage: null, realisable: team })).toEqual([]);
  });

  it('équipements : quantité entière positive, articles de câble ou inconnus refusés', () => {
    const e = nfErrors(base({ articles: { pco8: 1.5, cond_pco: 3, xyz: 1 } }), { cablage: team, realisable: null });
    expect(e).toEqual(['Quantité invalide pour Pose et raccordement PCO 8 FO.', 'Article inconnu : cond_pco.', 'Article inconnu : xyz.']);
    expect(nfWarnings(base({ articles: {} }))).toHaveLength(1);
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
  it('point bloquant : levé par un import Connect qui montre le ticket chez nous (décision du 04/12)', () => {
    const b = { categorie: 'technique' as const, motif: 'sortie_pco', label: 'Sortie PCO à réaliser', comment: '', by: 'M', at: '2026-12-02T12:24:41Z' };
    const imp = '2026-12-04T09:27:33Z';
    // Déclaré avant l'import, Connect le montre chez Partenaire : résolu, le ticket redevient une instance
    expect(activeBlocage(b, 'en cours', imp)).toBeNull();
    expect(naCategorie({ etat: 'en cours', followUp: { blocage: activeBlocage(b, 'en cours', imp) } })).toBe('instance');
    // Déclaré après le dernier import : litige orienteur jusqu'au prochain import
    expect(activeBlocage({ ...b, at: '2026-12-04T10:00:00Z' }, 'en cours', imp)).toEqual({ ...b, at: '2026-12-04T10:00:00Z' });
    // Chez IAM : litige Connect, le blocage reste affiché
    expect(activeBlocage(b, 'litige', imp)).toEqual(b);
    expect(activeBlocage(null, 'en cours', imp)).toBeNull();
  });
});

describe('équipes, activité et export', () => {
  it('compétences', () => {
    expect(canTake(['cablage'], 'realisable')).toBe(false);
    expect(canTake(['cablage', 'realisable'], 'realisable')).toBe(true);
    expect(canTake(undefined, 'cablage')).toBe(true);
  });

  it('activité par équipe et par orienteur', () => {
    const now = new Date('2026-11-25T18:00:00+01:00');
    const f1 = { ...emptyFollowUp('A'), stage: 'tirage' as const, cablage: team, updatedAt: '2026-11-25T10:00:00Z', history: [{ at: '2026-11-25T10:00:00Z', by: 'Nouhaila', kind: 'avancement' as const, text: '' }] };
    const f2 = { ...emptyFollowUp('B'), stage: 'nf' as const, cablage: team, nf: base({ date: '2026-11-24' }), history: [{ at: '2026-11-24T16:00:00Z', by: 'Nouhaila', kind: 'nf' as const, text: '' }] };
    const open = [
      { ref: 'A', secteur: 'FIDA', etat: 'en cours', stage: 'tirage' as const, litigeState: null },
      { ref: 'C', secteur: 'FIDA', etat: 'en cours', stage: 'non_affecte' as const, litigeState: null },
      { ref: 'D', secteur: 'FIDA', etat: 'litige', stage: 'non_affecte' as const, litigeState: 'sans_action' },
    ];
    const [t] = teamActivity([{ id: 't1', name: 'RAFIQ', connectName: 'FIDA', competences: ['cablage'] }], [f1, f2], open, now);
    expect(t).toMatchObject({ enCoursTotal: 1, enCours: { tirage: 1 }, nfToday: 0, nf7d: 1, cable30d: 262 });
    const [o] = orienteurActivity([{ name: 'Nouhaila', secteurs: ['FIDA'] }], [f1, f2], open, now);
    expect(o).toMatchObject({ saisiesToday: 1, saisies7d: 2, nf7d: 1, nonAffectes: 1, litigesSansAction: 1 });
    expect(casaDay('2026-11-25T23:30:00Z')).toBe('2026-11-26');
  });

  it('feuille de réception au format AVANCEMENT GLOBAL', () => {
    const f = { ...emptyFollowUp('101372477'), cablage: team, realisable: { id: 't2', name: 'MOUHA' }, nf: base({ articles: { tube_montee: 1, pco8: 1 } }) };
    const sheet = receptionSheet([{ ref: '101372477', secteur: 'FIDA', dc: 'AIN CHOK EL FIDA', adresse: 'x', followUp: f }, { ref: 'sans-nf', secteur: null, dc: '', adresse: '', followUp: emptyFollowUp('sans-nf') }]);
    expect(sheet).toHaveLength(3); // 2 header rows + the NF ticket only
    const [h, , row] = sheet;
    expect(row[h.indexOf('TYPE D\'INTERVENTION')]).toBe('sortie_pco');
    expect(row[h.indexOf('CHEF D\'EQUIPE')]).toBe('RAFIQ + MOUHA');
    expect(row[h.indexOf('DATE')]).toBe('25/11/2026');
    expect(row[h.indexOf('DEPART')]).toBe(907);
    expect(row[h.indexOf('TOTAL DE CABLE')]).toBe(262);
    expect(row[h.indexOf('1CF11')]).toBe(262);
    expect(row[h.indexOf('3CF51')]).toBe(1);
    expect(row[h.indexOf('4CC16')]).toBe(1);
    expect(row[h.indexOf('6CC1')]).toBe(1);
  });
});
