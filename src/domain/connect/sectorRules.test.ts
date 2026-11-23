import { describe, it, expect } from 'vitest';
import { activity, assignSector, fold, labelSector, locate, parseAddress, zoneKey, type Referentiel } from './sectorRules';

const ref = (extra: Partial<Referentiel> = {}): Referentiel => ({
  generatedAt: '', historyTickets: 0, sources: [], rules: {}, shared: {}, quartierVotes: {}, communeVotes: {},
  centroids: {}, communeCentroids: {}, ...extra,
});
const addr = (commune: string, quartier: string) => `CASA ANFA ,${commune} ,${quartier} ,Rue Taha Houcine ,Numéro 12`;

describe('lecture des données Connect', () => {
  it('activité lue dans « Type », jamais dans le libellé secteur', () => {
    expect(activity('SAV FTTH')).toBe('SAV');
    expect(activity('Raccordement FTTH')).toBe('Production');
  });

  it('libellés Connect : MAINTENANCE = secteur, PRODUCTION = DC (non utilisé)', () => {
    expect(labelSector('MAINTENANCE HADAOUIA')).toBe('Haddaouia');
    expect(labelSector('MAINTENANCE EL FIDA')).toBe('FIDA');
    expect(labelSector('MAINTENANCE N-UNIES')).toBe('Nations Unies/Bandoeng');
    expect(labelSector('MAINTENANCE GARE')).toBe('Hay Mohammadi');
    expect(labelSector('AIN HARROUDA')).toBe('Mohammedia');
    expect(labelSector('PRODUCTION EL FIDA')).toBeNull();
    expect(labelSector('MAINTENANCE')).toBeNull();
  });

  it('adresse IAM : arrondissement et quartier, code de quartier nettoyé', () => {
    expect(parseAddress('CASA ANFA ,CASABLANCA SIDI BELYOUT ,Quartier Gauthier ,Rue Taha Houcine ,Numéro 12'))
      .toEqual({ commune: 'CASABLANCA SIDI BELYOUT', quartier: 'Quartier Gauthier' });
    expect(parseAddress('CASA ,CASABLANCA MERS SULTAN ,Derb Korea 00008 - Derb Korea ,Rue 1')?.quartier).toBe('Derb Korea');
    expect(parseAddress('adresse incomplète')).toBeNull();
  });

  it('clé de quartier normalisée et toujours avec la DC', () => {
    expect(fold('Aïn Sebaâ, Hay-Mohammadi')).toBe('AIN SEBAA HAY MOHAMMADI');
    expect(zoneKey('ANFA', 'Casablanca Anfa', 'Quartier des Hôpitaux')).toBe('ANFA|CASABLANCA ANFA|QUARTIER DES HOPITAUX');
  });
});

describe('attribution du vrai secteur (ordre des règles)', () => {
  it('DC inconnue → hors périmètre ; adresse illisible → non classé', () => {
    expect(assignSector(ref(), 'RABAT', addr('X', 'Y')).confiance).toBe('hors périmètre');
    expect(assignSector(ref(), 'ANFA', 'illisible')).toMatchObject({ secteur: null, confiance: 'non classé' });
  });

  it('le même quartier donne deux secteurs selon la DC', () => {
    const r = ref({
      rules: {
        [zoneKey('ANFA', 'CASABLANCA ANFA', 'Quartier des Hôpitaux')]: { secteur: 'Maarif', par: 'Soufiane', date: '' },
        [zoneKey('AIN CHOK EL FIDA', 'CASABLANCA ANFA', 'Quartier des Hôpitaux')]: { secteur: 'FIDA', par: '', date: '' },
      },
    });
    expect(assignSector(r, 'ANFA', addr('CASABLANCA ANFA', 'Quartier des Hôpitaux'))).toMatchObject({ secteur: 'Maarif', confiance: 'validé', methode: 'Validé par Soufiane' });
    expect(assignSector(r, 'AIN CHOK EL FIDA', addr('CASABLANCA ANFA', 'Quartier des Hôpitaux')).secteur).toBe('FIDA');
  });

  it('règle validée avant la règle Mohammedia, elle-même avant l\'historique', () => {
    const zk = zoneKey('AIN SEBAA', 'MOHAMMEDIA', 'Centre');
    expect(assignSector(ref({ quartierVotes: { [zk]: { Anassi: 10 } } }), 'AIN SEBAA', addr('MOHAMMEDIA', 'Centre')))
      .toMatchObject({ secteur: 'Mohammedia', confiance: 'validé' });
    expect(assignSector(ref({ rules: { [zk]: { secteur: 'Anassi', par: '', date: '' } } }), 'AIN SEBAA', addr('MOHAMMEDIA', 'Centre')).secteur).toBe('Anassi');
  });

  it('historique du quartier : 80 % → sûr, sinon à vérifier ; quartier partagé → à vérifier', () => {
    const zk = zoneKey('AIN CHOK EL FIDA', 'CASABLANCA AIN CHOCK', 'Q');
    expect(assignSector(ref({ quartierVotes: { [zk]: { Haddaouia: 8, FIDA: 2 } } }), 'AIN CHOK EL FIDA', addr('CASABLANCA AIN CHOCK', 'Q')))
      .toMatchObject({ secteur: 'Haddaouia', confiance: 'sûr' });
    expect(assignSector(ref({ quartierVotes: { [zk]: { Haddaouia: 7, FIDA: 3 } } }), 'AIN CHOK EL FIDA', addr('CASABLANCA AIN CHOCK', 'Q')))
      .toMatchObject({ secteur: 'Haddaouia', confiance: 'à vérifier' });
    expect(assignSector(ref({ shared: { [zk]: true }, quartierVotes: { [zk]: { Haddaouia: 10 } } }), 'AIN CHOK EL FIDA', addr('CASABLANCA AIN CHOCK', 'Q')))
      .toMatchObject({ secteur: 'Haddaouia', confiance: 'à vérifier', methode: 'Quartier partagé entre secteurs' });
  });

  it('historique de l\'arrondissement : 90 % → probable, sinon à vérifier, sinon non classé', () => {
    const ck = 'ANFA|CASABLANCA ANFA';
    expect(assignSector(ref({ communeVotes: { [ck]: { Maarif: 9, ANFA: 1 } } }), 'ANFA', addr('CASABLANCA ANFA', 'Nouveau')))
      .toMatchObject({ secteur: 'Maarif', confiance: 'probable' });
    expect(assignSector(ref({ communeVotes: { [ck]: { Maarif: 8, ANFA: 2 } } }), 'ANFA', addr('CASABLANCA ANFA', 'Nouveau')).confiance).toBe('à vérifier');
    expect(assignSector(ref(), 'ANFA', addr('CASABLANCA ANFA', 'Nouveau'))).toMatchObject({ secteur: null, confiance: 'non classé' });
  });
});

describe('position sur la carte', () => {
  it('centre du quartier, sinon de l\'arrondissement (jamais inventée)', () => {
    const r = ref({ centroids: { 'CASABLANCA ANFA|GAUTHIER': [33.59, -7.63] }, communeCentroids: { 'CASABLANCA ANFA': [33.58, -7.62] } });
    expect(locate(r, addr('CASABLANCA ANFA', 'Gauthier'))).toMatchObject({ lat: 33.59, niveau: 'quartier' });
    expect(locate(r, addr('CASABLANCA ANFA', 'Inconnu'))).toMatchObject({ lat: 33.58, niveau: 'arrondissement' });
    expect(locate(r, addr('AILLEURS', 'Inconnu'))).toBeNull();
  });
});
