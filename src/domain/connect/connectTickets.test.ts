import { describe, it, expect } from 'vitest';
import { applyCorrections, CLOTURE, etatOf, exportRows, HORS_ZONE, isDegroupage, missingConnectColumns, operateurOf, readConnectRows } from './connectTickets';
import { zoneKey, type Referentiel } from './sectorRules';

const zk = zoneKey('AIN CHOK EL FIDA', 'CASABLANCA AIN CHOCK', 'Hay Salama');
const ref: Referentiel = {
  generatedAt: '', historyTickets: 0, sources: [], rules: {}, shared: {},
  quartierVotes: { [zk]: { FIDA: 10 } }, communeVotes: {}, centroids: {}, communeCentroids: {},
};
const row = (extra: Record<string, string> = {}): Record<string, string> => ({
  'Réf commande': 'C1', 'Date réception commande': '05/11/2026', Type: 'SAV FTTH', Statut: 'En cours', 'Étape en cours': 'Intervention',
  'En attente chez': 'Partenaire', 'En attente depuis (jours)': '9', 'Direction Commerciale': 'AIN CHOK EL FIDA',
  Secteur: 'MAINTENANCE HADAOUIA', Adresse: 'CASA ,CASABLANCA AIN CHOCK ,Hay Salama ,Rue 21 ,Numéro 5', Technicien: 'Ali', ...extra,
});

describe('état de suivi', () => {
  it('Suspendu, Gelée et NOK sont en litige, jamais en cours', () => {
    for (const s of ['Suspendu', 'Gelée', 'Intervention Terminée NOK', 'Traitement IAM Qualification NOK', 'Traitement Qualification NOK']) {
      expect(etatOf(s)).toBe('litige');
    }
  });
  it('Traitement PBC (point bloquant) est en cours', () => {
    expect(etatOf('Traitement PBC en Cours')).toBe('en cours');
  });
  it('SAV : intervention « Clôturée » dans Connect = ticket clos, quel que soit le statut (NA non concerné)', () => {
    const etat = (extra: Record<string, string>) => readConnectRows([row(extra)], ref)[0].etat;
    expect(etat({ Statut: 'Suspendu', "État de l'intervention": 'Clôturée' })).toBe('clos');
    expect(etat({ Statut: 'En cours', "État de l'intervention": 'Clôturée' })).toBe('clos');
    expect(etat({ Statut: 'Planifié', "État de l'intervention": 'Cloturee' })).toBe('clos');
    expect(etat({ Statut: 'Suspendu', "État de l'intervention": '' })).toBe('litige');
    expect(etat({ Statut: 'En cours', "État de l'intervention": 'Planifiée' })).toBe('en cours');
    expect(etat({ Type: 'Raccordement FTTH IAM', Statut: 'Intervention Terminée NOK', "État de l'intervention": 'Clôturée' })).toBe('litige');
  });
  it('clos et en cours', () => {
    for (const s of ['Clos', 'Terminée', 'Annulée', 'Intervention Terminée']) expect(etatOf(s)).toBe('clos');
    for (const s of ['Nouvelle', 'En cours', 'Planifié', 'En attente de qualification']) expect(etatOf(s)).toBe('en cours');
  });
});

describe('lecture de l\'export', () => {
  it('colonnes obligatoires', () => {
    expect(missingConnectColumns(['Direction Commerciale', 'Adresse', 'Type'])).toEqual(['Statut']);
  });

  it('vrai secteur, écart Connect et jours d\'attente', () => {
    const [t] = readConnectRows([row()], ref);
    expect(t).toMatchObject({ ref: 'C1', activite: 'SAV', etat: 'en cours', secteur: 'FIDA', confiance: 'sûr', ecart: true, attenteJours: 9, zone: zk });
    expect(readConnectRows([row({ 'En attente depuis (jours)': '' })], ref)[0].attenteJours).toBeNull();
    expect(readConnectRows([row({ Secteur: 'PRODUCTION EL FIDA' })], ref)[0].ecart).toBe(false);
  });
});

describe('opérateur : IAM ou dégroupage', () => {
  it('NA : colonne Opérateur ; SAV : Type IAM / Dégroupage', () => {
    expect(operateurOf('Raccordement FTTH IAM', 'Maroc Telecom')).toBe('IAM');
    expect(operateurOf('Raccordement Dégroupage FTTH', 'Inwi')).toBe('Inwi');
    expect(operateurOf('Raccordement Dégroupage FTTH', 'Orange Maroc')).toBe('Orange');
    expect(operateurOf('SAV FTTH IAM', '')).toBe('IAM');
    expect(operateurOf('SAV FTTH Dégroupage', '')).toBe('Dégroupage');
    expect(isDegroupage('Orange') && isDegroupage('Dégroupage') && !isDegroupage('IAM')).toBe(true);
  });
});

describe('position GPS fournie par Connect', () => {
  it('utilisée seulement si elle est valide, jamais inventée', () => {
    expect(readConnectRows([row({ 'GPS (lat, lng)': '33.5731, -7.5898' })], ref)[0].gps).toEqual({ lat: 33.5731, lng: -7.5898 });
    expect(readConnectRows([row({ 'GPS (lat, lng)': '33,5731; -7,5898' })], ref)[0].gps).toEqual({ lat: 33.5731, lng: -7.5898 });
    for (const bad of ['', '0, 0', 'inconnu', '200, 10']) expect(readConnectRows([row({ 'GPS (lat, lng)': bad })], ref)[0].gps).toBeNull();
  });
});

describe('corrections de l\'exploitation', () => {
  const tickets = readConnectRows([row(), row({ 'Réf commande': 'C2' })], ref);

  it('ticket avant quartier, quartier avant référentiel', () => {
    const out = applyCorrections(tickets, {
      tickets: { C1: { cible: 'Haddaouia', note: 'vu sur place', date: '2026-11-21T10:00:00Z' } },
      quartiers: { [zk]: { cible: 'Haddaouia', note: '', date: '2026-11-21T10:00:00Z' } },
    });
    expect(out[0]).toMatchObject({ secteur: 'Haddaouia', confiance: 'corrigé', correction: 'ticket', ecart: false });
    expect(out[0].methode).toContain('vu sur place');
    expect(out[1]).toMatchObject({ secteur: 'Haddaouia', correction: 'quartier' });
  });

  it('hors zone : sorti des compteurs, secteur calculé conservé', () => {
    const [t] = applyCorrections(tickets, { tickets: { C1: { cible: HORS_ZONE, note: '', date: '2026-11-21T10:00:00Z' } }, quartiers: {} });
    expect(t).toMatchObject({ horsZone: true, secteur: 'FIDA', correction: 'ticket' });
  });

  it('export : vrai secteur en premier, puis colonnes d\'origine', () => {
    const [r] = exportRows(applyCorrections(tickets, { tickets: { C1: { cible: HORS_ZONE, note: '', date: '2026-11-21T10:00:00Z' } }, quartiers: {} }));
    expect(Object.keys(r).slice(0, 6)).toEqual(['Vrai secteur', 'Activité', 'État', 'Confiance secteur', 'Méthode', 'Écart avec Connect']);
    expect(r['Vrai secteur']).toBe('Hors zone');
    expect(r['Réf commande']).toBe('C1');
  });
});

describe('ticket retiré (déjà clôturé, fausse manipulation Connect)', () => {
  it('le ticket est clos partout ; une correction de quartier ne ferme jamais un ticket', () => {
    const [t] = readConnectRows([row()], ref);
    const date = '2026-11-26T10:00:00Z';
    const [closed] = applyCorrections([t], { tickets: { C1: { cible: CLOTURE, note: 'fausse manip', date } }, quartiers: {} });
    expect(closed.etat).toBe('clos');
    expect(closed.secteur).toBe(t.secteur);
    const [byZone] = applyCorrections([t], { tickets: {}, quartiers: { [t.zone!]: { cible: CLOTURE, note: '', date } } });
    expect(byZone.etat).toBe(t.etat);
  });
});
