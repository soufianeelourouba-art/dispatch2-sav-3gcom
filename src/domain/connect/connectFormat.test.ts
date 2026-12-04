import { describe, expect, it } from 'vitest';
import { connectWorkbookRows, normalizeConnectRow } from './connectFormat';
import { etatOf, missingConnectColumns, readConnectRows } from './connectTickets';
import type { Referentiel } from './sectorRules';

const ref: Referentiel = {
  generatedAt: '', historyTickets: 0, sources: [], rules: {}, shared: {},
  quartierVotes: {}, communeVotes: {}, centroids: {}, communeCentroids: {},
};
const sav = (over: Record<string, string> = {}) => ({
  'Type de dossier': 'SAV', Workflow: 'SAV FTTH IAM', 'Référence opérateur': 'R348572817', 'Identifiant de ligne du client': 'alucoilfo',
  'Direction Commerciale': 'AIN SEBAA', Secteur: 'MAINTENANCE AIN SEBAA', Adresse: 'CASA AIN SEBAA HAY MOHAMADI ,CASABLANCA AIN SEBAA ,Quartier Beausite ,Bd Grande Ceinture ,',
  'Date de réception dans Connect': '27/11/2026 08:42', 'Date clôture intervention': '', 'État du dossier': 'En cours',
  'Étape en cours': 'Débriefing Pré-Intervention', 'Résultat Terrain': '', 'Motif envoyé à WimTech': '', 'Position GPS de la PTO': '',
  ...over,
});
const racc = (over: Record<string, string> = {}) => ({
  'Type de dossier': 'Commande', Workflow: 'Raccordement FTTH IAM', 'Référence opérateur': '101846253', 'Référence Connect': '101846253_01',
  Opérateur: 'Maroc Telecom', 'Direction Commerciale': 'AIN SEBAA', Secteur: 'PRODUCTION AIN SEBAA', SRO: 'OCCAS16-ZO-SP231.10', 'Nom du PCO': 'PCO-12',
  Adresse: 'CASA AIN SEBAA HAY MOHAMADI ,CASABLANCA AIN SEBAA ,Quartier Ain Sebaa ,Rue X ,', 'Date de réception dans Connect': '26/11/2026 22:44',
  'État du dossier': 'En cours', 'Étape en cours': 'Qualification', 'Motif du refus de qualification': '', 'Motif envoyé à WimTech': '', 'Date clôture intervention': '',
  ...over,
});
const etat = (r: Record<string, string>) => readConnectRows([normalizeConnectRow(r)], ref)[0];

describe('nouveau format Connect (27/11/2026, feuilles RACC et SAV)', () => {
  it('ramène les colonnes renommées à l’ancien format', () => {
    const n = normalizeConnectRow(racc());
    expect(missingConnectColumns(Object.keys(n))).toEqual([]);
    expect(n['Réf commande']).toBe('101846253');
    expect(n.Type).toBe('Raccordement FTTH IAM');
    expect(n.PCO).toBe('PCO-12');
    const t = etat(racc());
    expect(t.activite).toBe('Production');
    expect(t.reseau).toBe('IAM');
    expect(t.sro).toBe('OCCAS16-ZO-SP231.10');
  });
  it('laisse l’ancien format tel quel et lit les deux feuilles ensemble', () => {
    const old = { 'Réf commande': '1', Type: 'SAV FTTH IAM', Statut: 'Clos', Adresse: 'a', 'Direction Commerciale': 'ANFA' };
    expect(normalizeConnectRow(old)).toBe(old);
    expect(connectWorkbookRows([[racc()], [sav()]]).map(r => r.Type)).toEqual(['Raccordement FTTH IAM', 'SAV FTTH IAM']);
  });
  it('SAV : traité = clos, suspendu = litige, intervention clôturée = clos', () => {
    expect(etat(sav({ 'État du dossier': 'Envoyé à WimTech - traité' })).etat).toBe('clos');
    expect(etat(sav({ 'État du dossier': 'Envoyé à WimTech - suspendu' })).etat).toBe('litige');
    expect(etat(sav()).etat).toBe('en cours');
    expect(etat(sav({ 'Étape en cours': 'Validation', 'Date clôture intervention': '26/11/2026 14:07' })).etat).toBe('clos');
    expect(etat(sav({ 'Étape en cours': 'Traitement Echec Qualification' })).etat).toBe('litige');
  });
  it('NA : MES / REJ / annulé / SUS = clos, « En cours » lu avec l’étape', () => {
    // SUS (suspendu chez WimTech) : ni instance ni litige (décision du 04/12/2026)
    for (const s of ['Envoyé à WimTech - MES', 'Envoyé à WimTech - REJ', 'Envoyé à WimTech - SUS', 'Annulé par WimTech', 'Annulé', 'Mise en service technique faite, non envoyée à WimTech'])
      expect(etat(racc({ 'État du dossier': s })).etat).toBe('clos');
    for (const e of ['Traitement Echec Qualification', 'Traitement Intervention Echouée', 'Traitement Echec Intervention'])
      expect(etat(racc({ 'Étape en cours': e, 'Date clôture intervention': '20/11/2026 10:00' })).etat).toBe('litige');
    // Point bloquant / PBC: being handled, en cours
    for (const e of ['Traitement PBC', 'Traitement de POINT BLOQUANT', 'Traitement de POINT BLOQUNAT', 'Validation PBC Intervention', 'Exécution Intervention PBC'])
      expect(etat(racc({ 'Étape en cours': e, 'Date clôture intervention': '20/11/2026 10:00' })).etat).toBe('en cours');
    expect(etat(racc()).etat).toBe('en cours');
    const refus = etat(racc({ 'Motif du refus de qualification': 'Zone non couverte par le réseau fibre' }));
    expect(refus.etat).toBe('litige');
    expect(refus.motifOC).toBe('Zone non couverte par le réseau fibre');
  });
  it('NA : « En attente chez » décide (Partenaire = instance, Interne = litige Connect)', () => {
    // Résolution point bloquant, à valider par IAM (DFOIM00MW52Q41R) : chez IAM, donc litige Connect
    expect(etat(racc({ 'Étape en cours': 'Résolution point bloquant', 'En attente chez': 'Interne' })).etat).toBe('litige');
    // Traitement point bloquant planifié chez nous : instance
    expect(etat(racc({ 'Étape en cours': 'Traitement point bloquant', 'En attente chez': 'Partenaire' })).etat).toBe('en cours');
    // Échec de qualification renvoyé à IAM : litige ; qualification avec refus mais chez nous : instance
    expect(etat(racc({ 'Étape en cours': 'Traitement Echec Qualification', 'En attente chez': 'Interne' })).etat).toBe('litige');
    expect(etat(racc({ 'Étape en cours': 'Qualification', 'Motif du refus de qualification': 'Client absent', 'En attente chez': 'Partenaire' })).etat).toBe('en cours');
    // Suspendu, clos, annulé : selon le statut, quel que soit « En attente chez »
    expect(etat(racc({ 'État du dossier': 'Envoyé à WimTech - SUS', 'En attente chez': '' })).etat).toBe('clos');
    expect(etat(racc({ 'État du dossier': 'Envoyé à WimTech - SUS', 'En attente chez': 'Interne' })).etat).toBe('clos');
    expect(etat(racc({ 'État du dossier': 'Envoyé à WimTech - MES', 'En attente chez': 'Interne' })).etat).toBe('clos');
    expect(etat(racc({ 'État du dossier': 'Annulé par WimTech', 'En attente chez': 'Partenaire' })).etat).toBe('clos');
    // SAV : inchangé (la règle par « En attente chez » ne concerne que le NA)
    expect(etat(sav({ 'En attente chez': 'Interne' })).etat).toBe('en cours');
  });
  it('le motif « Réalisable » / « SAV traité » n’est pas un motif de litige ; la position vient de Connect', () => {
    expect(etat(racc({ 'Motif envoyé à WimTech': 'Réalisable' })).motifOC).toBe('');
    expect(etat(racc({ 'Motif envoyé à WimTech': 'Zone non desservie' })).motifOC).toBe('Zone non desservie');
    expect(etat(sav({ 'Position GPS de la PTO': '33.6957471, -7.368239' })).gps).toEqual({ lat: 33.6957471, lng: -7.368239 });
  });
  it('l’ancien format garde ses règles (« En cours » reste en cours)', () => {
    expect(etatOf('En cours')).toBe('en cours');
    expect(etatOf('Envoyé à WimTech - MES')).toBe('en cours');
  });
});
