// One color per Connect sector, the same on every view (cards, map, list).
export const SECTOR_COLORS: Record<string, string> = {
  FIDA: '#2563eb',
  Haddaouia: '#0891b2',
  Maarif: '#7c3aed',
  ANFA: '#c026d3',
  'Nations Unies/Bandoeng': '#db2777',
  Bernoussi: '#ea580c',
  'Ain Sebaa': '#d97706',
  'Hay Mohammadi': '#65a30d',
  Mohammedia: '#059669',
  Anassi: '#b45309',
};
export const UNKNOWN_COLOR = '#8a94a3';
export const sectorColor = (s: string | null | undefined) => (s ? SECTOR_COLORS[s] ?? UNKNOWN_COLOR : UNKNOWN_COLOR);

export const ACTIVITY_COLORS = { Production: '#0b5cad', SAV: '#e07a00' } as const;
