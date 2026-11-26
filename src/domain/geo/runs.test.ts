import { describe, expect, it } from 'vitest';
import { isExpired, runStatus } from './runs';

describe('historique des vérifications de fichiers', () => {
  const now = new Date('2026-11-26T12:00:00Z');
  it('gardé 7 jours puis supprimé', () => {
    expect(isExpired({ expiresAt: '2026-12-03T11:00:00Z' }, now)).toBe(false);
    expect(isExpired({ expiresAt: '2026-11-26T11:59:00Z' }, now)).toBe(true);
  });
  it('une vérification abandonnée en cours apparaît interrompue', () => {
    expect(runStatus({ status: 'en_cours', updatedAt: '2026-11-26T11:55:00Z' }, now)).toBe('en_cours');
    expect(runStatus({ status: 'en_cours', updatedAt: '2026-11-26T11:40:00Z' }, now)).toBe('interrompu');
    expect(runStatus({ status: 'termine', updatedAt: '2026-11-20T00:00:00Z' }, now)).toBe('termine');
  });
});
