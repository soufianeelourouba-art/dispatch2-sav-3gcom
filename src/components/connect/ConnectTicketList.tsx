import React, { useState } from 'react';
import { sectorColor } from '../../domain/connect/colors';
import type { ConnectRow } from '../../domain/connect/payload';

const PAGE = 200;
const ETAT_STYLE: Record<string, string> = {
  'en cours': 'bg-sky-100 text-sky-800',
  litige: 'bg-rose-100 text-rose-800',
  clos: 'bg-emerald-100 text-emerald-800',
};

/** Connect tickets, sorted by waiting days by the caller; "Réaffecter" on each row. */
export const ConnectTicketList: React.FC<{ tickets: ConnectRow[]; onReassign: (t: ConnectRow) => void }> = ({ tickets, onReassign }) => {
  const [limit, setLimit] = useState(PAGE);
  if (!tickets.length) return <div className="p-10 text-center text-sm text-slate-500">Aucun ticket pour cette sélection.</div>;
  return (
    <div>
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500 text-left">
            <tr>
              <th className="px-3 py-2.5">Réf commande</th>
              <th className="px-2 py-2.5">Réception</th>
              <th className="px-2 py-2.5">Statut</th>
              <th className="px-2 py-2.5">Étape</th>
              <th className="px-2 py-2.5">Attente</th>
              <th className="px-2 py-2.5 text-right">Jours</th>
              <th className="px-2 py-2.5">Vrai secteur</th>
              <th className="px-2 py-2.5">Secteur Connect</th>
              <th className="px-2 py-2.5">Adresse</th>
              <th className="px-2 py-2.5">Technicien</th>
              <th className="px-3 py-2.5" />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {tickets.slice(0, limit).map((t, i) => (
              <tr key={`${t.ref}-${i}`} className="hover:bg-slate-50/60">
                <td className="px-3 py-2 font-mono font-bold text-slate-900 whitespace-nowrap">
                  {t.ref}
                  <span className={`ml-1.5 px-1.5 py-0.5 rounded text-[10px] font-bold ${t.activite === 'SAV' ? 'bg-orange-100 text-orange-800' : 'bg-blue-100 text-blue-800'}`}>{t.activite === 'SAV' ? 'SAV' : 'NA'}</span>
                  <span className={`ml-1 px-1.5 py-0.5 rounded text-[10px] font-bold ${t.reseau === 'IAM' ? 'bg-slate-100 text-slate-700' : 'bg-violet-100 text-violet-800'}`}>{t.reseau}</span>
                </td>
                <td className="px-2 py-2 whitespace-nowrap text-slate-600">{t.dateReception}</td>
                <td className="px-2 py-2"><span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap ${ETAT_STYLE[t.etat]}`}>{t.statut}</span></td>
                <td className="px-2 py-2 text-slate-600">{t.etape}</td>
                <td className="px-2 py-2 text-slate-600">{t.attenteChez}</td>
                <td className={`px-2 py-2 text-right tabular-nums font-bold ${(t.attenteJours ?? 0) >= 7 ? 'text-amber-700' : 'text-slate-700'}`}>{t.attenteJours ?? ''}</td>
                <td className="px-2 py-2 whitespace-nowrap" title={`${t.confiance} · ${t.methode}`}>
                  <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900">
                    <span className="w-2 h-2 rounded-full" style={{ background: t.horsZone ? '#1b2430' : sectorColor(t.secteur) }} />
                    {t.horsZone ? 'Hors zone' : t.secteur ?? 'Non classé'}
                  </span>
                  {t.confiance === 'à vérifier' && !t.horsZone && <span className="ml-1 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold">à vérifier</span>}
                  {t.correction && <span className="ml-1 px-1.5 py-0.5 rounded bg-violet-100 text-violet-800 text-[10px] font-bold" title={t.methode}>corrigé</span>}
                </td>
                <td className={`px-2 py-2 whitespace-nowrap ${t.ecart ? 'text-rose-600 font-bold' : 'text-slate-400'}`} title={t.ecart ? 'Le libellé Connect désigne un autre secteur' : undefined}>{t.secteurConnect}</td>
                <td className="px-2 py-2 text-slate-600 max-w-72" title={t.adresse}>
                  <div className="truncate">{t.adresse}</div>
                  {t.geo && (t.geo.found
                    ? <span className={`text-[10px] font-bold ${t.geo.precision === 'numero' ? 'text-emerald-700' : 'text-amber-700'}`}>📍 {t.geo.precision === 'numero' ? 'adresse vérifiée' : t.geo.precision === 'lieu' ? 'lieu nommé' : 'niveau rue'}</span>
                    : <span className="text-[10px] font-bold text-slate-400">📍 introuvable{t.geo.refDc ? ` · DC ${t.geo.refDc}` : ''}</span>)}
                </td>
                <td className="px-2 py-2 text-slate-600">{t.technicien}</td>
                <td className="px-3 py-2 text-right">
                  <button type="button" onClick={() => onReassign(t)} className="px-2.5 py-1 rounded-lg border border-slate-200 font-semibold text-slate-700 hover:bg-slate-100 whitespace-nowrap" title="Changer de secteur ou mettre hors zone">
                    Réaffecter
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {tickets.length > limit && (
        <div className="px-3 py-2.5 text-xs text-slate-500 border-t border-slate-100">
          {limit.toLocaleString('fr-FR')} / {tickets.length.toLocaleString('fr-FR')} affichés ·{' '}
          <button type="button" className="font-bold text-brand-navy-700 hover:underline" onClick={() => setLimit(l => l + PAGE * 5)}>afficher plus</button>
        </div>
      )}
    </div>
  );
};
