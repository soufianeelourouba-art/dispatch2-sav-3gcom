import { describe, it, expect } from 'vitest';
import { addVotes, buildReferentiel, connectDate, ruleFromCorrection } from './referentiel';

describe('référentiel en base', () => {
  it('règles validées et quartiers partagés, clé avec la DC', () => {
    const rules = [
      ruleFromCorrection({ dc: 'ANFA', arrondissement: 'CASABLANCA ANFA', quartier: 'Quartier des Hôpitaux', secteur: 'Maarif', par: 'Soufiane', date: '2026-11-20' }),
      ruleFromCorrection({ dc: 'AIN CHOK EL FIDA', arrondissement: 'CASABLANCA AIN CHOCK', quartier: 'Hay Erraha Beauséjour', secteur: 'PARTAGE' }),
    ];
    const ref = buildReferentiel(rules, { quartierVotes: {}, communeVotes: {}, historyTickets: 0, sources: [], generatedAt: '', countedUpTo: '' }, { centroids: {}, communeCentroids: {} });
    expect(ref.rules['ANFA|CASABLANCA ANFA|QUARTIER DES HOPITAUX']).toEqual({ secteur: 'Maarif', par: 'Soufiane', date: '2026-11-20' });
    expect(ref.shared['AIN CHOK EL FIDA|CASABLANCA AIN CHOCK|HAY ERRAHA BEAUSEJOUR']).toBe(true);
  });

  it('date Connect comparable', () => {
    expect(connectDate('23/11/2026 16:55')).toBe('2026-11-23T16:55');
    expect(connectDate('05/11/2026')).toBe('2026-11-05T00:00');
    expect(connectDate('')).toBeNull();
  });
});

describe('mise à jour de l\'historique SAV à chaque export', () => {
  const row = (ref: string, date: string, secteur = 'MAINTENANCE HADAOUIA') => ({
    'Réf commande': ref, 'Date réception commande': date, 'Direction Commerciale': 'AIN CHOK EL FIDA', Secteur: secteur,
    Adresse: 'CASA ,CASABLANCA AIN CHOCK ,Hay Salama ,Rue 21 ,Numéro 5',
  });
  const base = { quartierVotes: { 'AIN CHOK EL FIDA|CASABLANCA AIN CHOCK|HAY SALAMA': { Haddaouia: 2 } }, communeVotes: {}, countedUpTo: '2026-11-20T10:26' };

  it('ajoute les votes MAINTENANCE des nouveaux tickets seulement, une fois par référence', () => {
    const out = addVotes(base, [
      row('R1', '20/11/2026 09:00'),                 // déjà compté dans l'historique
      row('R2', '21/11/2026 09:00'),
      row('R2', '21/11/2026 09:00'),                 // doublon dans le même fichier
      row('R3', '22/11/2026 09:00'),                 // déjà compté par un import précédent
      row('R4', '22/11/2026 09:00', 'PRODUCTION EL FIDA'), // libellé de DC : pas un vote
      row('R5', '22/11/2026 09:00', 'MAINTENANCE MAARIF'), // secteur hors de la DC : ignoré
    ], new Set(['R3']));
    expect(out.counted).toEqual(['R2']);
    expect(out.quartierVotes['AIN CHOK EL FIDA|CASABLANCA AIN CHOCK|HAY SALAMA']).toEqual({ Haddaouia: 3 });
    expect(out.communeVotes['AIN CHOK EL FIDA|CASABLANCA AIN CHOCK']).toEqual({ Haddaouia: 1 });
    expect(base.quartierVotes['AIN CHOK EL FIDA|CASABLANCA AIN CHOCK|HAY SALAMA']).toEqual({ Haddaouia: 2 }); // non modifié
  });
});
