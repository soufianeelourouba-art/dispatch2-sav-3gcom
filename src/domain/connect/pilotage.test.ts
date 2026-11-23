import { describe, expect, it } from 'vitest';
import { ageBucket, ageHours, pilotRows, pilotStats, stageOf } from './pilotage';
import type { ConnectRow } from './payload';

const row = (ref: string, dateReception: string, status: string | null): ConnectRow =>
  ({
    ref, dateReception, attenteJours: null,
    dispatch: status ? { id: ref, status, sectorName: '', technicianName: null, visitCount: 0, lastEventAt: null, litigeReason: null } : null,
  } as unknown as ConnectRow);

describe('pilotage', () => {
  it('étape dans le dispatch selon le statut', () => {
    expect(stageOf(null)).toBe('absent');
    expect(stageOf('TO_ASSIGN')).toBe('a_affecter');
    expect(stageOf('PROPOSED')).toBe('a_affecter');
    expect(stageOf('ZONE_TO_MAP')).toBe('a_affecter');
    expect(stageOf('ASSIGNED')).toBe('terrain');
    expect(stageOf('REOPENED')).toBe('terrain');
    expect(stageOf('LITIGE')).toBe('litige');
    expect(stageOf('SUSPENDED')).toBe('litige');
    expect(stageOf('COMPLETED')).toBe('nf');
  });

  it('âge depuis la réception Connect (heure du Maroc) et tranches SLA', () => {
    const now = new Date('2026-11-23T12:00:00+01:00');
    expect(ageHours({ dateReception: '22/11/2026 12:00', attenteJours: null }, now)).toBe(24);
    expect(ageHours({ dateReception: '', attenteJours: 3 }, now)).toBe(72);
    expect(ageHours({ dateReception: '', attenteJours: null }, now)).toBeNull();
    expect(ageBucket(23.9)).toBe('lt24');
    expect(ageBucket(24)).toBe('24to48');
    expect(ageBucket(100)).toBe('48to7j');
    expect(ageBucket(168)).toBe('ge7j');
    expect(ageBucket(null)).toBe('inconnu');
  });

  it('taux de dispatch, avancement et retards non dispatchés', () => {
    const now = new Date('2026-11-23T12:00:00+01:00');
    const rows = pilotRows([
      row('A', '23/11/2026 10:00', null),          // absent, 2 h
      row('B', '20/11/2026 10:00', null),          // absent, late
      row('C', '20/11/2026 10:00', 'TO_ASSIGN'),   // to assign, late
      row('D', '20/11/2026 10:00', 'ASSIGNED'),    // dispatched, late
      row('E', '10/11/2026 10:00', 'COMPLETED'),   // NF, ≥ 7 days
    ], now);
    const s = pilotStats(rows);
    expect(s.total).toBe(5);
    expect(s.byStage).toEqual({ absent: 2, a_affecter: 1, terrain: 1, litige: 0, nf: 1 });
    expect(s.dispatched).toBe(2);
    expect(s.dispatchRate).toBe(40);
    expect(s.nfRate).toBe(50);
    expect(s.late).toBe(4);
    expect(s.lateNotDispatched).toBe(2);
    expect(s.ge7j).toBe(1);
  });
});
