import React from 'react';
import {
  CABLE_POSE_LABELS, CONDUITE_LABELS, NF_ARTICLES, cableTotal, lineLength, type NfReport,
} from '../../domain/na/naFollowUp';

export const NfSummary: React.FC<{ report: NfReport }> = ({ report: r }) => (
  <div className="text-xs bg-emerald-50 border border-emerald-200 rounded-lg p-2.5 space-y-1">
    {r.type === 'sortie_pco' && <div>SRO <b>{r.sro}</b> · PCO <b>{r.pco}</b> · <b>{cableTotal(r)} m</b> de câble</div>}
    {r.cables.map((l, i) => <div key={i}>• {l.capacite} FO · {CABLE_POSE_LABELS[l.pose]}{l.conduite ? ` ${CONDUITE_LABELS[l.conduite]}` : ''} · {lineLength(l)} m</div>)}
    {Object.keys(r.articles).length > 0 && <div>{NF_ARTICLES.filter(a => r.articles[a.key]).map(a => `${a.label} × ${r.articles[a.key]}`).join(' · ')}</div>}
    {r.cableBranchement != null && <div>Câble de branchement : {r.cableBranchement} m (inventaire)</div>}
    {r.comment && <div className="text-slate-600">« {r.comment} »</div>}
  </div>
);

export const Chip: React.FC<{ on: boolean; onClick: () => void; children: React.ReactNode }> = ({ on, onClick, children }) => (
  <button type="button" onClick={onClick} className={`px-3 py-1.5 rounded-full text-xs font-bold border transition-colors ${on ? 'bg-brand-navy-900 text-white border-brand-navy-900' : 'bg-white text-slate-700 border-slate-300 hover:border-slate-500'}`}>{children}</button>
);

export const NextButton: React.FC<{ disabled?: boolean; onClick: () => void; children: React.ReactNode }> = ({ disabled, onClick, children }) => (
  <button type="button" disabled={disabled} onClick={onClick} className="px-4 py-2 rounded-lg bg-brand-navy-900 text-white text-sm font-bold disabled:opacity-40">{children}</button>
);

/** Connect "En attente depuis (jours)" and "En attente chez", e.g. "3 j · chez Partenaire". */
export const attenteText = (r: { attenteJours: number | null; attenteChez: string }) =>
  r.attenteJours == null ? '—' : `${r.attenteJours} j${r.attenteChez ? ` · chez ${r.attenteChez}` : ''}`;
