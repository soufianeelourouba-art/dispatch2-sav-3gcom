import React from 'react';
import type { ConnectRow } from '../../domain/connect/payload';
import type { Operateur } from '../../domain/connect/connectTickets';
import { ChevronRight, Phone } from 'lucide-react';

export interface VolumeGroup {
  key: string;
  label: string;
  color?: string;
  note?: string;
  /** Orienteurs to contact (sector level) */
  contacts?: string[];
  /** Open tickets (instance or litige), hors zone excluded */
  tickets: ConnectRow[];
}

export type ActiviteFiltre = 'toutes' | 'SAV' | 'Production';
export type EtatFiltre = 'ouverts' | 'en cours' | 'litige' | 'hors zone';

const fmt = (n: number) => n.toLocaleString('fr-FR');
const ROWS: { key: 'SAV' | 'Production'; label: string; operateurs: Operateur[] }[] = [
  { key: 'SAV', label: 'SAV', operateurs: ['IAM', 'Dégroupage'] },
  { key: 'Production', label: 'NA', operateurs: ['IAM', 'Inwi', 'Orange'] },
];

/**
 * One card per DC (or sector): SAV and NA tickets in instance / litige, then IAM vs unbundling (Inwi,
 * Orange). Clicking a figure filters the map and the list; the header opens the next level.
 */
export const VolumeCards: React.FC<{
  groups: VolumeGroup[];
  selected: string | null;
  filter: { activite: ActiviteFiltre; etat: EtatFiltre };
  onOpen?: (key: string) => void;
  onPick: (key: string, activite: ActiviteFiltre, etat: EtatFiltre) => void;
}> = ({ groups, selected, filter, onOpen, onPick }) => (
  <div className={`grid grid-cols-1 gap-3 ${groups.length > 3 ? 'md:grid-cols-2 xl:grid-cols-3' : 'lg:grid-cols-3'}`}>
    {groups.map(g => {
      const active = selected === g.key;
      const late = g.tickets.filter(t => t.etat === 'en cours' && (t.attenteJours ?? 0) >= 7).length;
      const cell = (activite: ActiviteFiltre, etat: EtatFiltre, n: number, tone: string) => {
        const on = active && filter.activite === activite && filter.etat === etat;
        return (
          <button
            type="button"
            onClick={e => { e.stopPropagation(); onPick(g.key, activite, etat); }}
            className={`w-full text-right px-2 py-1 rounded-lg tabular-nums font-bold transition-colors ${on ? 'bg-brand-navy-900 text-white' : `${tone} hover:bg-slate-100`}`}
            title="Afficher ces tickets sur la carte et dans la liste"
          >
            {fmt(n)}
          </button>
        );
      };
      return (
        <div key={g.key} className={`bg-white rounded-2xl border p-4 ${active ? 'border-brand-navy-900 ring-2 ring-brand-navy-700/20' : 'border-slate-200/80'}`}
          style={g.color ? { borderTopColor: g.color, borderTopWidth: 4 } : undefined}>
          <button type="button" onClick={() => (onOpen ? onOpen(g.key) : onPick(g.key, 'toutes', 'ouverts'))}
            className="w-full flex items-start justify-between gap-2 text-left group">
            <span>
              <span className="flex items-center gap-2 font-bold text-slate-900 text-base">
                {g.color && <span className="w-2.5 h-2.5 rounded-full" style={{ background: g.color }} />}
                {g.label}
                {onOpen && <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-slate-900" />}
              </span>
              {g.note && <span className="block text-[11px] text-slate-500">{g.note}</span>}
            </span>
            <span className="text-right">
              <span className="block text-3xl font-bold tabular-nums text-slate-900 leading-none">{fmt(g.tickets.length)}</span>
              <span className="text-[11px] text-slate-500">en instance + litige</span>
            </span>
          </button>

          <table className="w-full text-sm mt-3">
            <thead>
              <tr className="text-[10px] uppercase tracking-wider text-slate-400">
                <th className="text-left font-bold pb-1" />
                <th className="text-right font-bold pb-1 px-2">Instance</th>
                <th className="text-right font-bold pb-1 px-2">Litige</th>
                <th className="text-right font-bold pb-1 px-2">Total</th>
              </tr>
            </thead>
            <tbody>
              {ROWS.map(r => {
                const list = g.tickets.filter(t => t.activite === r.key);
                const enCours = list.filter(t => t.etat === 'en cours').length;
                const litige = list.filter(t => t.etat === 'litige').length;
                return (
                  <React.Fragment key={r.key}>
                    <tr className="border-t border-slate-100">
                      <td className="py-1 font-bold text-slate-700">{r.label}</td>
                      <td>{cell(r.key, 'en cours', enCours, 'text-sky-700')}</td>
                      <td>{cell(r.key, 'litige', litige, litige ? 'text-rose-600' : 'text-slate-300')}</td>
                      <td>{cell(r.key, 'ouverts', list.length, 'text-slate-900')}</td>
                    </tr>
                    <tr>
                      <td colSpan={4} className="pb-1.5 text-[11px] text-slate-500">
                        {r.operateurs.map((o, i) => (
                          <span key={o}>
                            {i > 0 && ' · '}
                            {o === 'IAM' ? 'IAM' : o === 'Dégroupage' ? 'Dégroupage' : o}{' '}
                            <b className="text-slate-800 tabular-nums">{fmt(list.filter(t => t.reseau === o).length)}</b>
                          </span>
                        ))}
                        {r.key === 'Production' && <span className="text-slate-400"> (dégroupage {fmt(list.filter(t => t.reseau !== 'IAM').length)})</span>}
                      </td>
                    </tr>
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>

          {late > 0 && <div className="text-xs font-semibold text-amber-700 mt-1">{fmt(late)} en instance depuis 7 jours ou plus</div>}
          {g.contacts && (
            <div className="text-[11px] text-slate-500 mt-2 pt-2 border-t border-slate-100 flex items-center gap-1">
              <Phone className="w-3 h-3" />
              {g.contacts.length ? `À relancer : ${g.contacts.join(', ')}` : <span className="text-amber-700">Aucun orienteur affecté</span>}
            </div>
          )}
        </div>
      );
    })}
  </div>
);
