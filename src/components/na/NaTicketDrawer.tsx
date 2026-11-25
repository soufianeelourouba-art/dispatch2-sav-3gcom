import React, { useMemo, useState } from 'react';
import { naPost } from '../../services/api';
import type { NaRow, NaTechnician } from '../../domain/na/payload';
import {
  CABLE_CAPACITIES, LITIGE_ACTION_LABELS, LITIGE_STATE_LABELS, NA_MANUAL_STAGES, NA_STAGE_LABELS, NF_ARTICLES, NF_TYPE_LABELS,
  canTake, cableByMode, cableTotal, nfErrors, nfWarnings,
  type GpsPoint, type LitigeActionKind, type NaStage, type NfReport, type NfType,
} from '../../domain/na/naFollowUp';
import { LITIGE_CHIP, STAGE_CHIP } from './naStyles';
import { AlertTriangle, CheckCircle2, X } from 'lucide-react';

const today = () => new Date().toISOString().slice(0, 10);
const input = 'w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm bg-white';

/** Side panel of one NA ticket: Connect data, teams, daily progress, litige action, NF report, history. */
export const NaTicketDrawer: React.FC<{ row: NaRow; technicians: NaTechnician[]; onClose: () => void; onSaved: () => Promise<void> }> = ({ row, technicians, onClose, onSaved }) => {
  const f = row.followUp;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [showNf, setShowNf] = useState(false);

  const act = async (body: Record<string, unknown>, done: string) => {
    setBusy(true);
    setError(null);
    setOk(null);
    try {
      await naPost({ ref: row.ref, ...body });
      await onSaved();
      setOk(done);
      return true;
    } catch (e: any) {
      setError(e?.message || 'Enregistrement impossible.');
      return false;
    } finally {
      setBusy(false);
    }
  };

  // Teams of the ticket's sector first
  const teams = useMemo(() => [...technicians].sort((a, b) => Number(b.connectName === row.secteur) - Number(a.connectName === row.secteur) || a.name.localeCompare(b.name)), [technicians, row.secteur]);
  const [cablage, setCablage] = useState(f.cablage?.id ?? '');
  const [realisable, setRealisable] = useState(f.realisable?.id ?? '');
  const [stage, setStage] = useState<NaStage>(NA_MANUAL_STAGES.includes(f.stage) ? f.stage : 'affecte');
  const [comment, setComment] = useState('');
  const [rdv, setRdv] = useState(f.rdvDate ?? '');
  const [kind, setKind] = useState<LitigeActionKind>('recyclage');
  const [litigeComment, setLitigeComment] = useState('');
  const [dueDate, setDueDate] = useState('');

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/30" onClick={onClose}>
      <div className="w-full max-w-2xl h-full bg-slate-50 overflow-y-auto shadow-2xl" onClick={e => e.stopPropagation()}>
        <div className="sticky top-0 z-10 bg-white border-b border-slate-200 px-5 py-3 flex items-start gap-3">
          <div className="flex-1">
            <div className="font-mono font-bold text-lg text-slate-900">{row.ref}</div>
            <div className="text-xs text-slate-500">{row.reseau} · {row.secteur ?? 'Non classé'} · reçu le {row.dateReception} · {row.statut}</div>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-100" aria-label="Fermer"><X className="w-5 h-5" /></button>
        </div>

        <div className="p-5 space-y-4 text-sm">
          {error && <div className="flex gap-2 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl px-3 py-2 text-xs"><AlertTriangle className="w-4 h-4 shrink-0" />{error}</div>}
          {ok && <div className="flex gap-2 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl px-3 py-2 text-xs"><CheckCircle2 className="w-4 h-4 shrink-0" />{ok}</div>}

          <Card title="Connect">
            <div className="text-xs space-y-1 text-slate-700">
              <div>{row.adresse}</div>
              <div>SRO <b>{row.sro || '—'}</b> · PCO <b>{row.pco || '—'}</b> · Étape Connect : {row.etape || '—'}{row.attenteJours != null ? ` · en attente depuis ${row.attenteJours} j` : ''}</div>
            </div>
          </Card>

          {row.etat === 'litige' && (
            <Card title="Litige Connect — action obligatoire" tone="rose">
              <div className="flex flex-wrap items-center gap-2 text-xs mb-2">
                <span className={`px-2 py-0.5 rounded-full font-bold ${LITIGE_CHIP[row.litigeState!]}`}>{LITIGE_STATE_LABELS[row.litigeState!]}</span>
                <span>Motif IAM : <b>{row.motif}</b></span>
              </div>
              {f.litigeAction && (
                <div className="text-xs bg-white border border-slate-200 rounded-lg p-2 mb-2">
                  Dernière action : <b>{LITIGE_ACTION_LABELS[f.litigeAction.kind]}</b>{f.litigeAction.dueDate ? ` pour le ${f.litigeAction.dueDate.split('-').reverse().join('/')}` : ''} — {f.litigeAction.comment}
                  <span className="text-slate-500"> ({f.litigeAction.by}, {new Date(f.litigeAction.at).toLocaleString('fr-FR')})</span>
                </div>
              )}
              <p className="text-xs text-slate-600 mb-2">Si le litige peut être levé : demandez à IAM de <b>recycler</b> le ticket (il repasse en instance). Sinon, demandez à l’agent IAM de l’<b>annuler</b>. L’import Connect suivant vérifie le résultat.</p>
              <div className="grid grid-cols-3 gap-1 mb-2">
                {(Object.keys(LITIGE_ACTION_LABELS) as LitigeActionKind[]).map(k => (
                  <button key={k} onClick={() => setKind(k)} className={`px-2 py-1.5 rounded-lg text-xs font-bold border ${kind === k ? 'bg-brand-navy-900 text-white border-brand-navy-900' : 'bg-white border-slate-200'}`}>{LITIGE_ACTION_LABELS[k]}</button>
                ))}
              </div>
              {kind === 'traitement' && <label className="block text-xs mb-2">Date prévue de traitement <input type="date" value={dueDate} onChange={e => setDueDate(e.target.value)} className={input} /></label>}
              <textarea value={litigeComment} onChange={e => setLitigeComment(e.target.value)} rows={2} className={input} placeholder="Commentaire obligatoire : ce qui a été fait, avec qui chez IAM, n° de demande…" />
              <button disabled={busy || litigeComment.trim().length < 5} onClick={() => void act({ action: 'LITIGE_ACTION', kind, comment: litigeComment, dueDate }, 'Action enregistrée.').then(s => s && setLitigeComment(''))}
                className="mt-2 px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-bold disabled:opacity-40">Enregistrer l’action</button>
            </Card>
          )}

          <Card title="Équipes NA">
            <div className="grid grid-cols-2 gap-2 text-xs">
              <label className="space-y-1"><span className="font-semibold text-slate-600">Équipe câblage (sortie PCO)</span>
                <select value={cablage} onChange={e => setCablage(e.target.value)} className={input}>
                  <option value="">—</option>
                  {teams.filter(t => canTake(t.competences, 'cablage')).map(t => <option key={t.id} value={t.id}>{t.name}{t.connectName !== row.secteur ? ` (${t.connectName ?? '?'})` : ''}</option>)}
                </select>
              </label>
              <label className="space-y-1"><span className="font-semibold text-slate-600">Équipe réalisable (branchement)</span>
                <select value={realisable} onChange={e => setRealisable(e.target.value)} className={input}>
                  <option value="">—</option>
                  {teams.filter(t => canTake(t.competences, 'realisable')).map(t => <option key={t.id} value={t.id}>{t.name}{t.connectName !== row.secteur ? ` (${t.connectName ?? '?'})` : ''}</option>)}
                </select>
              </label>
            </div>
            {!technicians.length && <p className="text-xs text-amber-700 mt-2">Aucune équipe NA : créez-les dans « Techniciens » en choisissant l’activité NA.</p>}
            <button disabled={busy || (cablage === (f.cablage?.id ?? '') && realisable === (f.realisable?.id ?? ''))}
              onClick={() => void act({ action: 'TEAMS', cablage: cablage || null, realisable: realisable || null }, 'Équipes enregistrées.')}
              className="mt-2 px-3 py-1.5 rounded-lg bg-brand-navy-900 text-white text-xs font-bold disabled:opacity-40">Enregistrer les équipes</button>
          </Card>

          {row.etat === 'en cours' && (
            <Card title="Avancement du jour">
              <div className="flex items-center gap-2 text-xs mb-2">Étape actuelle : <span className={`px-2 py-0.5 rounded-full font-semibold ${STAGE_CHIP[f.stage]}`}>{NA_STAGE_LABELS[f.stage]}</span>
                {f.rdvDate && <span>· RDV {f.rdvDate.replace('T', ' ')}</span>}</div>
              {f.stage !== 'nf' && (
                <>
                  <div className="grid grid-cols-4 gap-1 mb-2">
                    {NA_MANUAL_STAGES.map(s => <button key={s} onClick={() => setStage(s)} className={`px-2 py-1.5 rounded-lg text-xs font-bold border ${stage === s ? 'bg-brand-navy-900 text-white border-brand-navy-900' : 'bg-white border-slate-200'}`}>{NA_STAGE_LABELS[s]}</button>)}
                  </div>
                  {stage === 'rdv' && <label className="block text-xs mb-2">Date et heure du RDV <input type="datetime-local" value={rdv} onChange={e => setRdv(e.target.value)} className={input} /></label>}
                  <textarea value={comment} onChange={e => setComment(e.target.value)} rows={2} className={input} placeholder="Commentaire (ce qui a été fait aujourd’hui, blocage…)" />
                  <div className="flex gap-2 mt-2">
                    <button disabled={busy} onClick={() => void act({ action: 'PROGRESS', stage, comment, rdvDate: rdv }, 'Avancement enregistré.').then(s => s && setComment(''))}
                      className="px-3 py-1.5 rounded-lg bg-brand-navy-900 text-white text-xs font-bold disabled:opacity-40">Enregistrer l’avancement</button>
                    <button onClick={() => setShowNf(v => !v)} className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold">Passer en NF…</button>
                  </div>
                </>
              )}
              {f.nf && <NfSummary report={f.nf} />}
            </Card>
          )}

          {showNf && f.stage !== 'nf' && (
            <NfForm row={row} busy={busy} onSubmit={report => act({ action: 'NF', report }, 'NF enregistré.').then(s => { if (s) setShowNf(false); })} />
          )}

          <Card title="Historique">
            {!f.history.length && <p className="text-xs text-slate-500">Aucune saisie.</p>}
            <ul className="space-y-1.5 text-xs">
              {[...f.history].reverse().map((h, i) => (
                <li key={i} className="flex gap-2"><span className="text-slate-400 whitespace-nowrap">{new Date(h.at).toLocaleString('fr-FR')}</span><span><b>{h.by}</b> · {h.text}</span></li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
};

const Card: React.FC<{ title: string; tone?: 'rose'; children: React.ReactNode }> = ({ title, tone, children }) => (
  <section className={`rounded-xl border p-3 ${tone === 'rose' ? 'bg-rose-50/60 border-rose-200' : 'bg-white border-slate-200'}`}>
    <h4 className={`text-xs font-bold uppercase tracking-wider mb-2 ${tone === 'rose' ? 'text-rose-700' : 'text-slate-500'}`}>{title}</h4>
    {children}
  </section>
);

const NfSummary: React.FC<{ report: NfReport }> = ({ report: r }) => (
  <div className="mt-2 text-xs bg-emerald-50 border border-emerald-200 rounded-lg p-2 space-y-0.5">
    <div><b>NF {NF_TYPE_LABELS[r.type]}</b> du {r.date.split('-').reverse().join('/')}{r.type === 'sortie_pco' ? ` · SRO ${r.sro} · PCO ${r.pco} · ${cableTotal(r) ?? '?'} m au compteur (${r.capaciteCable} FO)` : ''}</div>
    {r.cableBranchement != null && <div>Câble de branchement : {r.cableBranchement} m (inventaire)</div>}
    <div>{NF_ARTICLES.filter(a => r.articles[a.key]).map(a => `${a.label} : ${r.articles[a.key]} ${a.unit}`).join(' · ')}</div>
  </div>
);

// ---------------------------------------------------------------- NF form

const parseGps = (s: string): GpsPoint | null => {
  const m = /(-?\d+(?:[.,]\d+)?)\s*[,; ]\s*(-?\d+(?:[.,]\d+)?)/.exec(s.trim());
  if (!m) return null;
  let lat = Number(m[1].replace(',', '.')), lng = Number(m[2].replace(',', '.'));
  if (lng > 0 && lat > 0 && lat > 20 && lng < 20) lng = -lng; // Casablanca: "33.57, 7.56" written without the minus
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
};

const NfForm: React.FC<{ row: NaRow; busy: boolean; onSubmit: (r: NfReport) => void }> = ({ row, busy, onSubmit }) => {
  const [type, setType] = useState<NfType>('sortie_pco');
  const [vals, setVals] = useState<Record<string, string>>({ sro: row.sro, pco: row.pco, date: today() });
  const set = (k: string, v: string) => setVals(x => ({ ...x, [k]: v }));
  const n = (k: string) => (vals[k] === undefined || vals[k] === '' ? null : Number(vals[k].replace(',', '.')));
  const report: NfReport = {
    type,
    cableBranchement: n('cableBranchement'),
    sro: vals.sro ?? '', pco: vals.pco ?? '',
    compteurDepart: type === 'sortie_pco' ? n('compteurDepart') : null,
    compteurArrivee: type === 'sortie_pco' ? n('compteurArrivee') : null,
    capaciteCable: type === 'sortie_pco' ? n('capaciteCable') : null,
    articles: type === 'sortie_pco' ? Object.fromEntries(NF_ARTICLES.map(a => [a.key, n(`a_${a.key}`) ?? 0]).filter(([, v]) => v !== 0)) : {},
    gpsPco: parseGps(vals.gpsPco ?? ''), gpsDerivation: parseGps(vals.gpsDerivation ?? ''), gpsSplitter: parseGps(vals.gpsSplitter ?? ''),
    date: vals.date ?? '', comment: vals.comment ?? '',
  };
  const teams = { cablage: row.followUp.cablage, realisable: row.followUp.realisable };
  const errors = nfErrors(report, teams);
  const warnings = nfWarnings(report);
  const num = (k: string, label: string, unit?: string) => (
    <label className="space-y-0.5 text-xs"><span className="block text-slate-600">{label}{unit ? ` (${unit})` : ''}</span>
      <input inputMode="decimal" value={vals[k] ?? ''} onChange={e => set(k, e.target.value)} className={input} /></label>
  );

  return (
    <Card title="Passage en NF">
      <div className="grid grid-cols-2 gap-1 mb-3">
        {(['sortie_pco', 'realisable'] as NfType[]).map(t => <button key={t} onClick={() => setType(t)} className={`px-2 py-2 rounded-lg text-sm font-bold border ${type === t ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-white border-slate-200'}`}>{NF_TYPE_LABELS[t]}</button>)}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <label className="space-y-0.5 text-xs"><span className="block text-slate-600">Date du NF</span><input type="date" value={vals.date} onChange={e => set('date', e.target.value)} className={input} /></label>
        {num('cableBranchement', type === 'realisable' ? 'Câble de branchement — obligatoire, inventaire (non payé)' : 'Câble de branchement — inventaire, non payé', 'm')}
      </div>

      {type === 'sortie_pco' && (
        <div className="space-y-3 mt-3">
          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-0.5 text-xs"><span className="block text-slate-600">SRO</span><input value={vals.sro ?? ''} onChange={e => set('sro', e.target.value)} className={input} /></label>
            <label className="space-y-0.5 text-xs"><span className="block text-slate-600">PCO (référence)</span><input value={vals.pco ?? ''} onChange={e => set('pco', e.target.value)} className={input} /></label>
          </div>
          <div className="grid grid-cols-4 gap-2 items-end">
            {num('compteurDepart', 'Compteur départ', 'm')}
            {num('compteurArrivee', 'Compteur arrivée', 'm')}
            <div className="text-xs"><span className="block text-slate-600">Total câble</span><div className="px-2.5 py-1.5 rounded-lg bg-slate-100 font-bold">{cableTotal(report) ?? '—'} m</div></div>
            <label className="space-y-0.5 text-xs"><span className="block text-slate-600">Capacité câble</span>
              <select value={vals.capaciteCable ?? ''} onChange={e => set('capaciteCable', e.target.value)} className={input}>
                <option value="">—</option>{CABLE_CAPACITIES.map(c => <option key={c} value={c}>{c} FO</option>)}
              </select></label>
          </div>
          <div>
            <div className="text-xs font-bold text-slate-700 mb-1">Mètres posés par mode de pose (payés) — total {cableByMode(report)} m</div>
            <div className="grid grid-cols-3 gap-2">{NF_ARTICLES.filter(a => a.group === 'cable').map(a => <React.Fragment key={a.key}>{num(`a_${a.key}`, a.label.replace('Câble en ', ''), a.unit)}</React.Fragment>)}</div>
          </div>
          <div>
            <div className="text-xs font-bold text-slate-700 mb-1">Équipements installés (unités)</div>
            <div className="grid grid-cols-3 gap-2">{NF_ARTICLES.filter(a => a.group === 'equipement').map(a => <React.Fragment key={a.key}>{num(`a_${a.key}`, a.label)}</React.Fragment>)}</div>
          </div>
          <div>
            <div className="text-xs font-bold text-slate-700 mb-1">Coordonnées GPS (facultatif, « 33.5757, -7.5687 »)</div>
            <div className="grid grid-cols-3 gap-2">
              {([['gpsPco', 'PCO'], ['gpsDerivation', 'Dérivation'], ['gpsSplitter', 'Splitter']] as const).map(([k, l]) => (
                <label key={k} className="space-y-0.5 text-xs"><span className="block text-slate-600">{l}</span><input value={vals[k] ?? ''} onChange={e => set(k, e.target.value)} className={`${input} ${vals[k] && !parseGps(vals[k]) ? 'border-rose-400' : ''}`} /></label>
              ))}
            </div>
          </div>
        </div>
      )}
      <label className="block mt-3 text-xs"><span className="block text-slate-600">Commentaire</span><textarea value={vals.comment ?? ''} onChange={e => set('comment', e.target.value)} rows={2} className={input} /></label>

      {errors.length > 0 && <ul className="mt-2 text-xs text-rose-700 list-disc pl-4">{errors.map(e => <li key={e}>{e}</li>)}</ul>}
      {warnings.length > 0 && <ul className="mt-2 text-xs text-amber-700 list-disc pl-4">{warnings.map(e => <li key={e}>{e}</li>)}</ul>}
      <button disabled={busy || errors.length > 0} onClick={() => onSubmit(report)} className="mt-3 w-full py-2 rounded-lg bg-emerald-600 text-white font-bold disabled:opacity-40">Enregistrer le NF</button>
    </Card>
  );
};
