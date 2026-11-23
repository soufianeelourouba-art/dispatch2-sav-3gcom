import React from 'react';
import { ACTIVITY_COLORS } from '../../domain/connect/colors';
import type { ConnectRow } from '../../domain/connect/payload';
import { Phone } from 'lucide-react';

export interface Group {
  key: string;
  label: string;
  color?: string;
  note?: string;
  /** Orienteurs to contact for this sector */
  contacts?: string[];
  tickets: ConnectRow[];
}

const fmt = (n: number) => n.toLocaleString('fr-FR');

/** One card per DC or sector: total, Production / SAV, en cours, litige, waiting ≥ 7 days. Click = next level. */
export const GroupCards: React.FC<{ groups: Group[]; selected: string | null; onSelect: (key: string) => void; hint: string }> = ({ groups, selected, onSelect, hint }) => {
  const max = Math.max(1, ...groups.map(g => g.tickets.length));
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
      {groups.map(g => {
        const prod = g.tickets.filter(t => t.activite === 'Production').length;
        const sav = g.tickets.length - prod;
        const enCours = g.tickets.filter(t => t.etat === 'en cours').length;
        const litige = g.tickets.filter(t => t.etat === 'litige').length;
        const late = g.tickets.filter(t => t.etat === 'en cours' && (t.attenteJours ?? 0) >= 7).length;
        const active = selected === g.key;
        return (
          <button
            key={g.key}
            type="button"
            onClick={() => onSelect(g.key)}
            title={hint}
            className={`text-left bg-white rounded-2xl border p-4 transition-colors ${active ? 'border-brand-navy-900 ring-2 ring-brand-navy-700/20' : 'border-slate-200/80 hover:bg-slate-50'}`}
            style={g.color ? { borderTopColor: g.color, borderTopWidth: 4 } : undefined}
          >
            <div className="flex items-start justify-between gap-2">
              <span className="font-bold text-slate-900 flex items-center gap-2">
                {g.color && <span className="w-2.5 h-2.5 rounded-full" style={{ background: g.color }} />}
                {g.label}
              </span>
              <span className="text-2xl font-bold tabular-nums text-slate-900 leading-none">{fmt(g.tickets.length)}</span>
            </div>
            <div className="h-2 rounded-full bg-slate-100 overflow-hidden flex mt-3" aria-hidden>
              <div style={{ width: `${(100 * prod) / max}%`, background: ACTIVITY_COLORS.Production }} />
              <div style={{ width: `${(100 * sav) / max}%`, background: ACTIVITY_COLORS.SAV }} />
            </div>
            <div className="flex justify-between text-xs text-slate-600 mt-2">
              <span><b className="text-slate-900">{fmt(prod)}</b> Production</span>
              <span><b className="text-slate-900">{fmt(sav)}</b> SAV</span>
            </div>
            <div className="flex justify-between text-xs mt-1">
              <span className="text-sky-700"><b>{fmt(enCours)}</b> en cours</span>
              <span className={litige ? 'text-rose-600' : 'text-slate-400'}><b>{fmt(litige)}</b> litige</span>
            </div>
            {late > 0 && <div className="text-xs font-semibold text-amber-700 mt-1">{fmt(late)} en cours en attente ≥ 7 j</div>}
            {g.note && <div className="text-[11px] text-slate-500 mt-1">{g.note}</div>}
            {g.contacts && (
              <div className="text-[11px] text-slate-500 mt-2 pt-2 border-t border-slate-100 flex items-center gap-1">
                <Phone className="w-3 h-3" />
                {g.contacts.length ? `À relancer : ${g.contacts.join(', ')}` : <span className="text-amber-700">Aucun orienteur affecté</span>}
              </div>
            )}
          </button>
        );
      })}
    </div>
  );
};
