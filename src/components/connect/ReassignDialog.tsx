import React, { useState } from 'react';
import { HORS_ZONE } from '../../domain/connect/connectTickets';
import { DC_LABELS, DC_SECTORS, fold } from '../../domain/connect/sectorRules';
import { sectorColor } from '../../domain/connect/colors';
import type { ConnectRow, CorrectionRow } from '../../domain/connect/payload';
import { X } from 'lucide-react';

export interface ReassignRequest {
  /** Ticket chosen in the list ("ticket" scope possible), or null for a map bubble */
  ticket: ConnectRow | null;
  /** Tickets of the quartier concerned (same DC) */
  zoneTickets: ConnectRow[];
}

/** Reassign a ticket or a whole quartier to another sector of the same DC, or put it "hors zone". */
export const ReassignDialog: React.FC<{
  request: ReassignRequest;
  corrections: CorrectionRow[];
  busy: boolean;
  onClose: () => void;
  onSave: (scope: 'ticket' | 'quartier', cible: string, note: string) => void;
  onRemove: (scope: 'ticket' | 'quartier') => void;
}> = ({ request, corrections, busy, onClose, onSave, onRemove }) => {
  const { ticket, zoneTickets } = request;
  const sample = ticket ?? zoneTickets[0];
  const dc = fold(sample.dc);
  const sectors = DC_SECTORS[dc] ?? [];
  const canZone = Boolean(sample.zone) && sample.loc?.niveau === 'quartier';
  const [scope, setScope] = useState<'ticket' | 'quartier'>(ticket ? 'ticket' : 'quartier');
  const [cible, setCible] = useState<string>(sample.horsZone ? HORS_ZONE : sample.secteur ?? '');
  const [note, setNote] = useState('');
  const existingTicket = ticket ? corrections.find(c => c.scope === 'ticket' && c.key === ticket.ref) : undefined;
  const existingZone = sample.zone ? corrections.find(c => c.scope === 'quartier' && c.key === sample.zone) : undefined;
  const choice = (selected: boolean) => `flex items-center gap-2 px-3 py-2 rounded-xl border text-sm cursor-pointer ${selected ? 'border-brand-navy-900 bg-slate-50 font-bold' : 'border-slate-200 hover:bg-slate-50'}`;

  return (
    <div className="fixed inset-0 z-50 bg-brand-navy-950/50 flex items-center justify-center p-4" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" className="bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
          <h2 className="font-bold text-slate-900">Réaffecter {scope === 'ticket' ? 'le ticket' : 'le quartier'}</h2>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-100" aria-label="Fermer"><X className="w-4 h-4" /></button>
        </div>
        <div className="p-5 space-y-4 text-sm">
          <dl className="grid grid-cols-[110px_1fr] gap-y-1.5 text-xs">
            {ticket && <><dt className="text-slate-500">Ticket</dt><dd className="font-mono font-bold">{ticket.ref} · {ticket.activite} · {ticket.statut}</dd></>}
            <dt className="text-slate-500">DC</dt><dd>{DC_LABELS[dc] ?? sample.dc}</dd>
            <dt className="text-slate-500">Quartier</dt><dd>{sample.quartier || '—'} <span className="text-slate-400">({sample.commune || 'arrondissement inconnu'})</span></dd>
            <dt className="text-slate-500">Secteur actuel</dt>
            <dd className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full" style={{ background: sectorColor(sample.secteur) }} />
              {sample.horsZone ? 'Hors zone' : sample.secteur ?? 'Non classé'} <span className="text-slate-400">· {sample.methode}</span>
            </dd>
          </dl>

          {ticket && canZone && (
            <fieldset className="space-y-2">
              <legend className="text-xs font-bold text-slate-500 mb-1">Appliquer à</legend>
              <label className={choice(scope === 'ticket')}><input type="radio" checked={scope === 'ticket'} onChange={() => setScope('ticket')} /> Ce ticket seulement</label>
              <label className={choice(scope === 'quartier')}>
                <input type="radio" checked={scope === 'quartier'} onChange={() => setScope('quartier')} />
                <span>Tout le quartier « {sample.quartier} » dans cette DC ({zoneTickets.length} ticket{zoneTickets.length > 1 ? 's' : ''} de cet export, et les prochains)</span>
              </label>
            </fieldset>
          )}

          <fieldset className="space-y-2">
            <legend className="text-xs font-bold text-slate-500 mb-1">Nouveau secteur</legend>
            <div className="grid grid-cols-2 gap-2">
              {sectors.map(s => (
                <label key={s} className={choice(cible === s)}>
                  <input type="radio" name="cible" checked={cible === s} onChange={() => setCible(s)} className="sr-only" />
                  <span className="w-2.5 h-2.5 rounded-full" style={{ background: sectorColor(s) }} />{s}
                </label>
              ))}
              <label className={`${choice(cible === HORS_ZONE)} col-span-2`}>
                <input type="radio" name="cible" checked={cible === HORS_ZONE} onChange={() => setCible(HORS_ZONE)} className="sr-only" />
                Hors zone <span className="text-slate-400 font-normal">(retiré de tous les compteurs)</span>
              </label>
            </div>
          </fieldset>

          <label className="block space-y-1">
            <span className="text-xs font-bold text-slate-500">Commentaire (facultatif)</span>
            <input value={note} onChange={e => setNote(e.target.value)} placeholder="Ex. vérifié sur la carte, rue côté Haddaouia"
              className="w-full border border-slate-300 rounded-xl px-3 py-2" />
          </label>
          <p className="text-[11px] text-slate-500">La correction est enregistrée en base et s’applique pour tous les utilisateurs.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 px-5 py-4 border-t border-slate-100">
          {scope === 'ticket' && existingTicket && <button disabled={busy} onClick={() => onRemove('ticket')} className="px-3 py-2 text-xs font-bold text-rose-700 bg-rose-50 rounded-xl hover:bg-rose-100">Annuler la correction du ticket</button>}
          {scope === 'quartier' && existingZone && <button disabled={busy} onClick={() => onRemove('quartier')} className="px-3 py-2 text-xs font-bold text-rose-700 bg-rose-50 rounded-xl hover:bg-rose-100">Annuler la correction du quartier</button>}
          <span className="flex-1" />
          <button onClick={onClose} className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl">Fermer</button>
          <button disabled={!cible || busy} onClick={() => onSave(scope, cible, note.trim())} className="px-4 py-2 text-xs font-bold text-white bg-brand-navy-900 rounded-xl disabled:opacity-40">
            {busy ? 'Enregistrement…' : 'Enregistrer'}
          </button>
        </div>
      </div>
    </div>
  );
};
