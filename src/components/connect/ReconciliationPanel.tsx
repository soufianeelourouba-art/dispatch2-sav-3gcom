import React, { useState } from 'react';
import { GAP_LABELS, type GapKind } from '../../domain/connect/reconcile';
import { sectorColor } from '../../domain/connect/colors';
import type { GapRow } from '../../domain/connect/payload';
import { StatusPill } from '../tickets/StatusPill';
import type { TicketStatus } from '../../types';
import { Search } from 'lucide-react';

const KIND_STYLE: Record<GapKind, string> = {
  ABSENT_DISPATCH: 'bg-rose-600 text-white',
  NF_NOT_CLOSED: 'bg-orange-100 text-orange-800',
  CLOSED_IN_CONNECT: 'bg-orange-100 text-orange-800',
  LITIGE_MISMATCH: 'bg-amber-100 text-amber-900',
  SECTOR_MISMATCH: 'bg-amber-100 text-amber-900',
  ABSENT_CONNECT: 'bg-slate-200 text-slate-700',
};
const KIND_HELP: Record<GapKind, string> = {
  ABSENT_DISPATCH: 'Ticket officiel non pris en charge : à importer depuis le fichier du chef de secteur.',
  NF_NOT_CLOSED: 'Travail fait mais pas clôturé dans Connect : paiement en risque.',
  CLOSED_IN_CONNECT: 'On travaille pour rien : à retirer du dispatch.',
  LITIGE_MISMATCH: 'États incohérents entre Connect et le dispatch.',
  SECTOR_MISMATCH: 'Traité par un autre secteur que le vrai secteur Connect.',
  ABSENT_CONNECT: 'Inconnu de Connect sur la période de l’export : à vérifier (non payable).',
};
const ORDER: GapKind[] = ['ABSENT_DISPATCH', 'NF_NOT_CLOSED', 'CLOSED_IN_CONNECT', 'LITIGE_MISMATCH', 'SECTOR_MISMATCH', 'ABSENT_CONNECT'];

/** Every gap between Connect (official, payment) and the dispatch, with who to contact. */
export const ReconciliationPanel: React.FC<{
  gaps: GapRow[];
  sectorContacts: Record<string, string[]>;
  onOpenDispatchTicket: (id: string) => void;
}> = ({ gaps, sectorContacts, onOpenDispatchTicket }) => {
  const [kind, setKind] = useState<GapKind>('ABSENT_DISPATCH');
  const [search, setSearch] = useState('');
  const counts = Object.fromEntries(ORDER.map(k => [k, gaps.filter(g => g.kinds.includes(k)).length])) as Record<GapKind, number>;
  const q = search.trim().toLowerCase();
  const rows = gaps
    .filter(g => g.kinds.includes(kind))
    .filter(g => !q || [g.ref, g.connect?.adresse, g.dispatch?.clientName, g.connectSector, g.dispatchSector].some(v => (v || '').toLowerCase().includes(q)))
    .sort((a, b) => (b.connect?.attenteJours ?? -1) - (a.connect?.attenteJours ?? -1));

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-2">
        {ORDER.map(k => (
          <button key={k} onClick={() => setKind(k)}
            className={`text-left p-3 rounded-xl border transition-colors ${kind === k ? 'border-brand-navy-900 ring-2 ring-brand-navy-700/20 bg-white' : 'border-slate-200 bg-white hover:bg-slate-50'}`}>
            <div className={`text-xl font-bold tabular-nums ${counts[k] && k === 'ABSENT_DISPATCH' ? 'text-rose-600' : 'text-slate-900'}`}>{counts[k]}</div>
            <div className="text-[11px] text-slate-600 leading-tight">{GAP_LABELS[k]}</div>
          </button>
        ))}
      </div>

      <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-2 p-3 border-b border-slate-100">
          <p className="text-xs text-slate-600"><b className="text-slate-900">{GAP_LABELS[kind]}</b> — {KIND_HELP[kind]}</p>
          <div className="relative md:w-64">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Réf, adresse, client, secteur…"
              className="w-full text-xs bg-slate-50 border border-slate-200 rounded-xl pl-9 pr-3 py-2" />
          </div>
        </div>
        {rows.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">Aucun écart de ce type. 👍</div>
        ) : (
          <div className="divide-y divide-slate-100">
            {rows.slice(0, 300).map(g => {
              const sector = g.connectSector ?? g.dispatchSector;
              const contacts = sector ? sectorContacts[sector] ?? [] : [];
              return (
                <div key={g.ref} className="px-3 py-2.5 grid grid-cols-1 md:grid-cols-[150px_1fr_1fr_170px] gap-2 md:gap-4 text-xs">
                  <div>
                    <div className="font-mono font-bold text-sm text-slate-900">{g.ref}</div>
                    <div className="flex flex-wrap gap-1 mt-1">
                      {g.kinds.map(k => <span key={k} className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${KIND_STYLE[k]}`}>{GAP_LABELS[k]}</span>)}
                    </div>
                  </div>
                  <div className="space-y-0.5">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Connect</div>
                    {g.connect ? (
                      <>
                        <div><b className={g.connect.etat === 'litige' ? 'text-rose-700' : g.connect.etat === 'clos' ? 'text-emerald-700' : 'text-sky-700'}>{g.connect.statut}</b> · {g.connect.etape}</div>
                        <div className="text-slate-500">Reçu {g.connect.dateReception}{g.connect.attenteJours != null && <> · en attente depuis <b className={g.connect.attenteJours >= 7 ? 'text-amber-700' : ''}>{g.connect.attenteJours} j</b></>}</div>
                        <div className="text-slate-500 truncate" title={g.connect.adresse}>{g.connect.adresse}</div>
                      </>
                    ) : <div className="text-slate-400">Absent de l’export Connect</div>}
                  </div>
                  <div className="space-y-0.5">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Dispatch</div>
                    {g.dispatch ? (
                      <>
                        <div className="flex items-center gap-1.5 flex-wrap"><StatusPill status={g.dispatch.currentStatus as TicketStatus} /> {g.dispatch.sectorName}</div>
                        <div className="text-slate-600">{g.dispatch.clientName}{g.dispatch.technicianName && <> · 👤 {g.dispatch.technicianName}</>}</div>
                        <button onClick={() => onOpenDispatchTicket(g.dispatch!.id)} className="font-semibold text-brand-navy-700 hover:underline">Historique</button>
                      </>
                    ) : <div className="text-rose-700 font-semibold">Absent du dispatch</div>}
                  </div>
                  <div className="space-y-0.5">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Vrai secteur</div>
                    {sector ? (
                      <div className="flex items-center gap-1.5 font-semibold text-slate-900"><span className="w-2 h-2 rounded-full" style={{ background: sectorColor(sector) }} />{g.connectSector ?? '—'}</div>
                    ) : <div className="text-slate-400">Non classé</div>}
                    {g.kinds.includes('SECTOR_MISMATCH') && <div className="text-amber-700">Dispatch : {g.dispatchSector}</div>}
                    <div className="text-slate-500">{contacts.length ? `À relancer : ${contacts.join(', ')}` : sector ? 'Aucun orienteur affecté' : ''}</div>
                  </div>
                </div>
              );
            })}
            {rows.length > 300 && <div className="px-3 py-2.5 text-xs text-slate-500">300 / {rows.length} affichés : affinez avec la recherche.</div>}
          </div>
        )}
      </div>
    </div>
  );
};
