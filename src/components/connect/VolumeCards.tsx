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
export type ReseauFiltre = '' | 'IAM' | 'Dégroupage';

const fmt = (n: number) => n.toLocaleString('fr-FR');
const isIam = (t: ConnectRow) => t.reseau === 'IAM';

/**
 * One card per DC (or sector): SAV and NA tickets in instance / litige, then IAM vs unbundling (Inwi,
 * Orange). Clicking a figure filters the map and the list; the header opens the next level.
 */
export const VolumeCards: React.FC<{
  groups: VolumeGroup[];
  selected: string | null;
  filter: { activite: ActiviteFiltre; etat: EtatFiltre; reseau: ReseauFiltre };
  onOpen?: (key: string) => void;
  onPick: (key: string, activite: ActiviteFiltre, etat: EtatFiltre, reseau: ReseauFiltre) => void;
}> = ({ groups, selected, filter, onOpen, onPick }) => (
  <div className={`grid grid-cols-1 gap-3 ${groups.length > 3 ? 'md:grid-cols-2 xl:grid-cols-3' : 'lg:grid-cols-3'}`}>
    {groups.map(g => {
      const active = selected === g.key;
      const late = g.tickets.filter(t => t.etat === 'en cours' && (t.attenteJours ?? 0) >= 7).length;
      const cell = (activite: ActiviteFiltre, etat: EtatFiltre, reseau: ReseauFiltre, n: number, tone: string) => {
        const on = active && filter.activite === activite && filter.etat === etat && filter.reseau === reseau;
        return (
          <button
            type="button"
            onClick={e => { e.stopPropagation(); onPick(g.key, activite, etat, reseau); }}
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
          <button type="button" onClick={() => (onOpen ? onOpen(g.key) : onPick(g.key, 'toutes', 'ouverts', ''))}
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
              {(['SAV', 'Production'] as const).map(act => {
                const all = g.tickets.filter(t => t.activite === act);
                const line = (label: React.ReactNode, reseau: ReseauFiltre, list: ConnectRow[], main: boolean) => {
                  const enCours = list.filter(t => t.etat === 'en cours').length;
                  const litige = list.filter(t => t.etat === 'litige').length;
                  return (
                    <tr key={reseau || 'all'} className={main ? 'border-t border-slate-200' : ''}>
                      <td className={main ? 'pt-1.5 font-bold text-slate-800' : 'pl-3 text-[12px] text-slate-600'}>{label}</td>
                      <td className={main ? 'pt-1.5' : ''}>{cell(act, 'en cours', reseau, enCours, main ? 'text-sky-700' : 'text-sky-600 font-semibold')}</td>
                      <td className={main ? 'pt-1.5' : ''}>{cell(act, 'litige', reseau, litige, litige ? 'text-rose-600' : 'text-slate-300')}</td>
                      <td className={main ? 'pt-1.5' : ''}>{cell(act, 'ouverts', reseau, list.length, 'text-slate-900')}</td>
                    </tr>
                  );
                };
                const deg = all.filter(t => !isIam(t));
                const inwi = deg.filter(t => t.reseau === 'Inwi' && t.etat === 'en cours').length;
                const orange = deg.filter(t => t.reseau === 'Orange' && t.etat === 'en cours').length;
                return (
                  <React.Fragment key={act}>
                    {line(act === 'SAV' ? 'SAV' : 'NA', '', all, true)}
                    {line('dont IAM', 'IAM', all.filter(isIam), false)}
                    {line(
                      <span>dont Dégroupage{act === 'Production' && <span className="block text-[10px] text-slate-400">instance : Inwi {fmt(inwi)} · Orange {fmt(orange)}</span>}</span>,
                      'Dégroupage', deg, false,
                    )}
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
