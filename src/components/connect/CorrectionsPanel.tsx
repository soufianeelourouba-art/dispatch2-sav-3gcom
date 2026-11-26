import React, { useState } from 'react';
import { CLOTURE, HORS_ZONE } from '../../domain/connect/connectTickets';
import { DC_LABELS, fold } from '../../domain/connect/sectorRules';
import { sectorColor } from '../../domain/connect/colors';
import type { CorrectionRow } from '../../domain/connect/payload';

/** Active corrections (shared by every user): author, date, comment; cancellable. */
export const CorrectionsPanel: React.FC<{ corrections: CorrectionRow[]; onCancel: (c: CorrectionRow) => Promise<void> }> = ({ corrections, onCancel }) => {
  const [busy, setBusy] = useState<string | null>(null);
  const sorted = [...corrections].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  if (!sorted.length) {
    return <div className="bg-white rounded-2xl border border-slate-200/80 p-10 text-center text-sm text-slate-500">Aucune correction enregistrée. Utilisez « Réaffecter » sur un ticket ou sur une bulle de la carte.</div>;
  }
  return (
    <div className="bg-white rounded-2xl border border-slate-200/80 overflow-x-auto">
      <table className="w-full text-xs">
        <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500 text-left">
          <tr>
            <th className="px-3 py-2.5">Portée</th>
            <th className="px-2 py-2.5">Ticket / quartier</th>
            <th className="px-2 py-2.5">DC</th>
            <th className="px-2 py-2.5">Nouveau secteur</th>
            <th className="px-2 py-2.5">Commentaire</th>
            <th className="px-2 py-2.5">Par</th>
            <th className="px-2 py-2.5">Le</th>
            <th className="px-3 py-2.5" />
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {sorted.map(c => (
            <tr key={c.id}>
              <td className="px-3 py-2"><span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${c.scope === 'quartier' ? 'bg-violet-100 text-violet-800' : 'bg-slate-100 text-slate-700'}`}>{c.scope === 'quartier' ? 'Quartier' : 'Ticket'}</span></td>
              <td className="px-2 py-2 font-semibold text-slate-900">{c.libelle}</td>
              <td className="px-2 py-2 text-slate-600">{DC_LABELS[fold(c.dc)] ?? c.dc}</td>
              <td className="px-2 py-2">
                {c.cible === CLOTURE
                  ? <span className="font-bold text-rose-700">Retiré (déjà clôturé)</span>
                  : c.cible === HORS_ZONE
                  ? <span className="font-bold text-slate-900">Hors zone</span>
                  : <span className="inline-flex items-center gap-1.5 font-bold text-slate-900"><span className="w-2 h-2 rounded-full" style={{ background: sectorColor(c.cible) }} />{c.cible}</span>}
              </td>
              <td className="px-2 py-2 text-slate-600">{c.note || '—'}</td>
              <td className="px-2 py-2 text-slate-600">{c.authorName}</td>
              <td className="px-2 py-2 text-slate-500 whitespace-nowrap">{new Date(c.createdAt).toLocaleString('fr-FR')}</td>
              <td className="px-3 py-2 text-right">
                <button disabled={busy === c.id} onClick={async () => { setBusy(c.id); try { await onCancel(c); } finally { setBusy(null); } }}
                  className="px-2.5 py-1 rounded-lg text-rose-700 bg-rose-50 font-semibold hover:bg-rose-100 disabled:opacity-40">Annuler</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};
