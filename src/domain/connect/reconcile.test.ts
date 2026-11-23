import { describe, it, expect } from 'vitest';
import { countByKind, gapsForSectors, reconcile } from './reconcile';
import type { ConnectTicket } from './connectTickets';
import type { Sector, Ticket } from '../../types';

const sectors = [
  { id: 's-fida', connectName: 'FIDA' },
  { id: 's-hadd', connectName: 'Haddaouia' },
] as Sector[];

const c = (ref: string, extra: Partial<ConnectTicket> = {}): ConnectTicket => ({
  ref, activite: 'SAV', etat: 'en cours', secteur: 'FIDA', horsZone: false, statut: 'En cours', ...extra,
} as ConnectTicket);

const d = (ticketNumber: string, extra: Partial<Ticket> = {}): Ticket => ({
  id: `tkt-${ticketNumber}`, ticketNumber, currentStatus: 'ASSIGNED', sectorId: 's-fida', registeredAt: '2026-11-10T09:00:00Z', ...extra,
} as Ticket);

const period = { from: '2026-11-01T00:00', to: '2026-11-23T23:59' };
const kindsOf = (gaps: ReturnType<typeof reconcile>, ref: string) => gaps.find(g => g.ref === ref)?.kinds ?? [];

describe('rapprochement Connect ↔ dispatch (SAV)', () => {
  it('ticket ouvert dans Connect absent du dispatch (en cours et litige), clos ignoré', () => {
    const gaps = reconcile([c('R1'), c('R2', { etat: 'litige' }), c('R3', { etat: 'clos' })], [], sectors, period);
    expect(kindsOf(gaps, 'R1')).toEqual(['ABSENT_DISPATCH']);
    expect(kindsOf(gaps, 'R2')).toEqual(['ABSENT_DISPATCH']);
    expect(kindsOf(gaps, 'R3')).toEqual([]);
  });

  it('NF chez nous mais ouvert dans Connect ; clos dans Connect mais ouvert chez nous', () => {
    const gaps = reconcile(
      [c('R1'), c('R2', { etat: 'clos' })],
      [d('R1', { currentStatus: 'COMPLETED' }), d('R2', { currentStatus: 'ASSIGNED' })],
      sectors, period,
    );
    expect(kindsOf(gaps, 'R1')).toEqual(['NF_NOT_CLOSED']);
    expect(kindsOf(gaps, 'R2')).toEqual(['CLOSED_IN_CONNECT']);
  });

  it('litige d\'un seul côté (Suspendu / NOK Connect ↔ Litige / Suspendu dispatch)', () => {
    const gaps = reconcile(
      [c('R1', { etat: 'litige' }), c('R2'), c('R3', { etat: 'litige' })],
      [d('R1'), d('R2', { currentStatus: 'SUSPENDED' }), d('R3', { currentStatus: 'LITIGE' })],
      sectors, period,
    );
    expect(kindsOf(gaps, 'R1')).toEqual(['LITIGE_MISMATCH']);
    expect(kindsOf(gaps, 'R2')).toEqual(['LITIGE_MISMATCH']);
    expect(kindsOf(gaps, 'R3')).toEqual([]);
  });

  it('secteur différent du vrai secteur Connect', () => {
    const gaps = reconcile([c('R1', { secteur: 'Haddaouia' })], [d('R1', { sectorId: 's-fida' })], sectors, period);
    expect(gaps[0]).toMatchObject({ kinds: ['SECTOR_MISMATCH'], connectSector: 'Haddaouia', dispatchSector: 'FIDA' });
  });

  it('absent de Connect sur la période de l\'export, hors tickets manuels', () => {
    const gaps = reconcile([], [
      d('R9'),
      d('R8', { registeredAt: '2026-10-01T09:00:00Z' }),
      d('M1', { origin: 'MANUAL' }),
    ], sectors, period);
    expect(gaps.map(g => [g.ref, g.kinds[0]])).toEqual([['R9', 'ABSENT_CONNECT']]);
  });

  it('production et hors zone exclus ; ticket conforme sans écart', () => {
    const gaps = reconcile(
      [c('P1', { activite: 'Production' }), c('H1', { horsZone: true }), c('R1')],
      [d('R1')],
      sectors, period,
    );
    expect(gaps).toEqual([]);
  });

  it('orienteur : écarts de ses secteurs (côté Connect ou côté dispatch)', () => {
    const gaps = reconcile(
      [c('R1', { secteur: 'FIDA' }), c('R2', { secteur: 'Haddaouia' }), c('R3', { secteur: 'Haddaouia' })],
      [d('R3', { sectorId: 's-fida' })],
      sectors, period,
    );
    expect(gapsForSectors(gaps, ['FIDA']).map(g => g.ref)).toEqual(['R1', 'R3']);
    expect(countByKind(gaps)).toMatchObject({ ABSENT_DISPATCH: 2, SECTOR_MISMATCH: 1 });
  });
});
