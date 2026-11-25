import React, { useState } from 'react';
import type { NaRow } from '../../domain/na/payload';
import {
  CABLE_CAPACITIES, CABLE_POSE_LABELS, CONDUITE_LABELS, EQUIPMENT_GROUPS, NF_TYPE_LABELS,
  cableTotal, lineLength, nfErrors, nfWarnings,
  type CableLine, type CablePose, type ConduiteType, type GpsPoint, type NfReport, type NfType,
} from '../../domain/na/naFollowUp';
import { Chip, NfSummary, NextButton } from './naParts';
import { Cable, ChevronLeft, Minus, Plus, Trash2 } from 'lucide-react';

const input = 'w-full border border-slate-300 rounded-lg px-2.5 py-2 text-sm bg-white';
type Step = 'type' | 'pco' | 'cables' | 'equipements' | 'branchement' | 'gps' | 'recap';
const STEP_TITLES: Record<Step, string> = {
  type: 'Type d’intervention', pco: 'Point de raccordement', cables: 'Câbles posés', equipements: 'Équipements installés',
  branchement: 'Câble de branchement', gps: 'Coordonnées GPS', recap: 'Vérification et validation',
};
const flow = (t: NfType): Step[] => (t === 'realisable' ? ['type', 'branchement', 'recap'] : ['type', 'pco', 'cables', 'equipements', 'branchement', 'gps', 'recap']);

const toNum = (s: string) => (s.trim() === '' ? null : Number(s.replace(',', '.')));
const parseGps = (s: string): GpsPoint | null => {
  const m = /(-?\d+(?:[.,]\d+)?)\s*[,; ]\s*(-?\d+(?:[.,]\d+)?)/.exec(s.trim());
  if (!m) return null;
  const lat = Number(m[1].replace(',', '.'));
  let lng = Number(m[2].replace(',', '.'));
  if (lat > 20 && lng > 0 && lng < 20) lng = -lng; // Casablanca: "33.57, 7.56" written without the minus
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
};

/**
 * NF report, one question at a time: type, connection point, each cable (capacity → laying → length),
 * equipment by category (category → type → quantity), drop cable, GPS, then a summary to validate.
 */
export const NfWizard: React.FC<{ row: NaRow; busy: boolean; onSubmit: (r: NfReport) => void }> = ({ row, busy, onSubmit }) => {
  const [type, setType] = useState<NfType>(row.followUp.cablage ? 'sortie_pco' : 'realisable');
  const [step, setStep] = useState<Step>('type');
  const [sro, setSro] = useState(row.sro);
  const [pco, setPco] = useState(row.pco);
  const [cables, setCables] = useState<CableLine[]>([]);
  const [articles, setArticles] = useState<Record<string, number>>({});
  const [branchement, setBranchement] = useState('');
  const [gps, setGps] = useState({ pco: '', derivation: '', splitter: '' });
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [comment, setComment] = useState('');

  const report: NfReport = {
    type, cableBranchement: toNum(branchement), sro: type === 'sortie_pco' ? sro : '', pco: type === 'sortie_pco' ? pco : '',
    cables: type === 'sortie_pco' ? cables : [], articles: type === 'sortie_pco' ? Object.fromEntries(Object.entries(articles).filter(([, v]) => v > 0)) : {},
    gpsPco: parseGps(gps.pco), gpsDerivation: parseGps(gps.derivation), gpsSplitter: parseGps(gps.splitter), date, comment,
  };
  const steps = flow(type);
  const idx = steps.indexOf(step);
  const errors = nfErrors(report, { cablage: row.followUp.cablage, realisable: row.followUp.realisable });
  const canNext: Record<Step, boolean> = {
    type: true,
    pco: !!sro.trim() && !!pco.trim(),
    cables: cables.length > 0,
    equipements: true,
    branchement: type === 'sortie_pco' || (toNum(branchement) ?? 0) > 0,
    gps: Object.values(gps).every(v => !v.trim() || !!parseGps(v)),
    recap: errors.length === 0,
  };
  const go = (d: 1 | -1) => setStep(steps[Math.min(steps.length - 1, Math.max(0, idx + d))]);

  return (
    <div className="space-y-4">
      {/* Progress */}
      <div>
        <div className="flex justify-between text-[11px] text-slate-500 mb-1"><span>Étape {idx + 1} / {steps.length}</span><span className="font-bold text-slate-800">{STEP_TITLES[step]}</span></div>
        <div className="flex gap-1">{steps.map((s, i) => <div key={s} className={`h-1.5 flex-1 rounded-full ${i <= idx ? 'bg-emerald-500' : 'bg-slate-200'}`} />)}</div>
      </div>

      {step === 'type' && (
        <div className="grid grid-cols-2 gap-3">
          {(['sortie_pco', 'realisable'] as NfType[]).map(t => (
            <button key={t} type="button" onClick={() => setType(t)} className={`p-4 rounded-xl border-2 text-left ${type === t ? 'border-emerald-500 bg-emerald-50' : 'border-slate-200 bg-white hover:border-slate-400'}`}>
              <div className="font-bold text-slate-900">{NF_TYPE_LABELS[t]}</div>
              <div className="text-xs text-slate-500 mt-1">{t === 'sortie_pco' ? 'Câble posé au-delà du branchement, PCO, splitter, dérivations… (payé)' : 'Branchement seul depuis un PCO existant'}</div>
            </button>
          ))}
        </div>
      )}

      {step === 'pco' && (
        <div className="space-y-3">
          <label className="block text-xs font-semibold text-slate-600">SRO<input value={sro} onChange={e => setSro(e.target.value)} className={`${input} mt-1`} /></label>
          <label className="block text-xs font-semibold text-slate-600">PCO (référence)<input value={pco} onChange={e => setPco(e.target.value)} className={`${input} mt-1`} placeholder="ex. AS 422" autoFocus /></label>
          <p className="text-[11px] text-slate-500">Pré-rempli depuis Connect quand il est connu.</p>
        </div>
      )}

      {step === 'cables' && <CablesStep cables={cables} onChange={setCables} />}

      {step === 'equipements' && <EquipmentStep articles={articles} onChange={setArticles} />}

      {step === 'branchement' && (
        <div className="space-y-2">
          <label className="block text-xs font-semibold text-slate-600">Longueur du câble de branchement (m){type === 'realisable' ? ' — obligatoire' : ' — facultatif'}
            <input inputMode="decimal" value={branchement} onChange={e => setBranchement(e.target.value)} className={`${input} mt-1`} autoFocus /></label>
          <p className="text-[11px] text-slate-500">Pour l’inventaire du câble uniquement : la pose du branchement n’est pas payée.</p>
        </div>
      )}

      {step === 'gps' && (
        <div className="space-y-2">
          {(['pco', 'derivation', 'splitter'] as const).map(k => (
            <label key={k} className="block text-xs font-semibold text-slate-600">{k === 'pco' ? 'PCO' : k === 'derivation' ? 'Dérivation' : 'Splitter'}
              <input value={gps[k]} onChange={e => setGps(g => ({ ...g, [k]: e.target.value }))} placeholder="33.5757, -7.5687"
                className={`${input} mt-1 ${gps[k] && !parseGps(gps[k]) ? 'border-rose-400' : ''}`} /></label>
          ))}
          <p className="text-[11px] text-slate-500">Facultatif. Copiez les coordonnées depuis Google Maps (latitude, longitude).</p>
        </div>
      )}

      {step === 'recap' && (
        <div className="space-y-3">
          <div className="text-xs font-bold text-slate-700">{NF_TYPE_LABELS[type]}</div>
          <NfSummary report={report} />
          <label className="block text-xs font-semibold text-slate-600">Date du NF<input type="date" value={date} onChange={e => setDate(e.target.value)} className={`${input} mt-1`} /></label>
          <textarea value={comment} onChange={e => setComment(e.target.value)} rows={2} className={input} placeholder="Commentaire (facultatif)" />
          {errors.length > 0 && <ul className="text-xs text-rose-700 list-disc pl-4">{errors.map(e => <li key={e}>{e}</li>)}</ul>}
          {nfWarnings(report).map(w => <p key={w} className="text-xs text-amber-700">{w}</p>)}
        </div>
      )}

      <div className="flex items-center justify-between pt-2 border-t border-slate-100">
        <button type="button" disabled={idx === 0} onClick={() => go(-1)} className="flex items-center gap-1 text-sm font-semibold text-slate-600 disabled:opacity-0"><ChevronLeft className="w-4 h-4" /> Précédent</button>
        {step === 'recap'
          ? <button type="button" disabled={busy || !canNext.recap} onClick={() => onSubmit(report)} className="px-5 py-2.5 rounded-lg bg-emerald-600 text-white font-bold disabled:opacity-40">Valider le NF</button>
          : <NextButton disabled={!canNext[step]} onClick={() => go(1)}>Suivant</NextButton>}
      </div>
    </div>
  );
};

// ---------------------------------------------------------------- cables

const CablesStep: React.FC<{ cables: CableLine[]; onChange: (c: CableLine[]) => void }> = ({ cables, onChange }) => {
  const [adding, setAdding] = useState(cables.length === 0);
  const [capacite, setCapacite] = useState<number | null>(null);
  const [pose, setPose] = useState<CablePose | null>(null);
  const [conduite, setConduite] = useState<ConduiteType | null>(null);
  const [mode, setMode] = useState<'longueur' | 'compteur'>('compteur');
  const [vals, setVals] = useState({ longueur: '', depart: '', arrivee: '' });
  const draft: CableLine | null = capacite && pose ? {
    capacite, pose, conduite: pose === 'conduite' ? conduite : null,
    compteurDepart: mode === 'compteur' ? toNum(vals.depart) : null, compteurArrivee: mode === 'compteur' ? toNum(vals.arrivee) : null,
    longueur: mode === 'longueur' ? toNum(vals.longueur) ?? 0 : 0,
  } : null;
  const valid = !!draft && (pose !== 'conduite' || !!conduite) && lineLength(draft) > 0;
  const reset = () => { setCapacite(null); setPose(null); setConduite(null); setVals({ longueur: '', depart: '', arrivee: '' }); };

  return (
    <div className="space-y-3">
      {cables.map((l, i) => (
        <div key={i} className="flex items-center gap-3 bg-white border border-slate-200 rounded-xl px-3 py-2">
          <Cable className="w-4 h-4 text-emerald-600" />
          <span className="flex-1 text-sm"><b>{l.capacite} FO</b> · {CABLE_POSE_LABELS[l.pose]}{l.conduite ? ` ${CONDUITE_LABELS[l.conduite]}` : ''} · <b>{lineLength(l)} m</b>
            {l.compteurDepart != null && <span className="text-xs text-slate-500"> (compteur {l.compteurDepart} → {l.compteurArrivee})</span>}</span>
          <button type="button" onClick={() => onChange(cables.filter((_, j) => j !== i))} className="p-1 text-slate-400 hover:text-rose-600" aria-label="Retirer"><Trash2 className="w-4 h-4" /></button>
        </div>
      ))}
      {cables.length > 0 && <div className="text-xs text-slate-600">Total : <b>{cableTotal({ cables })} m</b></div>}

      {adding ? (
        <div className="bg-slate-100/70 rounded-xl p-3 space-y-3">
          <div>
            <div className="text-xs font-semibold text-slate-600 mb-1">1. Capacité du câble</div>
            <div className="flex flex-wrap gap-1.5">{CABLE_CAPACITIES.map(c => <Chip key={c} on={capacite === c} onClick={() => setCapacite(c)}>{c} FO</Chip>)}</div>
          </div>
          {capacite && (
            <div>
              <div className="text-xs font-semibold text-slate-600 mb-1">2. Mode de pose</div>
              <div className="flex flex-wrap gap-1.5">{(Object.keys(CABLE_POSE_LABELS) as CablePose[]).map(p => <Chip key={p} on={pose === p} onClick={() => setPose(p)}>{CABLE_POSE_LABELS[p]}</Chip>)}</div>
              {pose === 'conduite' && (
                <div className="flex flex-wrap gap-1.5 mt-2"><span className="text-xs text-slate-500 self-center">Ligne du bordereau :</span>
                  {(Object.keys(CONDUITE_LABELS) as ConduiteType[]).map(c => <Chip key={c} on={conduite === c} onClick={() => setConduite(c)}>{CONDUITE_LABELS[c]}</Chip>)}</div>
              )}
            </div>
          )}
          {pose && (pose !== 'conduite' || conduite) && (
            <div>
              <div className="text-xs font-semibold text-slate-600 mb-1">3. Longueur</div>
              <div className="flex gap-1.5 mb-2"><Chip on={mode === 'compteur'} onClick={() => setMode('compteur')}>Compteur départ / arrivée</Chip><Chip on={mode === 'longueur'} onClick={() => setMode('longueur')}>Longueur directe</Chip></div>
              {mode === 'compteur' ? (
                <div className="grid grid-cols-3 gap-2 items-end">
                  <label className="text-xs text-slate-600">Départ<input inputMode="decimal" value={vals.depart} onChange={e => setVals(v => ({ ...v, depart: e.target.value }))} className={`${input} mt-1`} /></label>
                  <label className="text-xs text-slate-600">Arrivée<input inputMode="decimal" value={vals.arrivee} onChange={e => setVals(v => ({ ...v, arrivee: e.target.value }))} className={`${input} mt-1`} /></label>
                  <div className="text-sm font-bold px-2 py-2 rounded-lg bg-white text-center">{draft ? `${lineLength(draft)} m` : '—'}</div>
                </div>
              ) : (
                <label className="text-xs text-slate-600">Mètres posés<input inputMode="decimal" value={vals.longueur} onChange={e => setVals(v => ({ ...v, longueur: e.target.value }))} className={`${input} mt-1`} /></label>
              )}
            </div>
          )}
          <div className="flex gap-2">
            <button type="button" disabled={!valid} onClick={() => { onChange([...cables, draft!]); reset(); setAdding(false); }} className="px-3 py-2 rounded-lg bg-emerald-600 text-white text-xs font-bold disabled:opacity-40">Ajouter ce câble</button>
            {cables.length > 0 && <button type="button" onClick={() => { reset(); setAdding(false); }} className="px-3 py-2 text-xs text-slate-500">Annuler</button>}
          </div>
        </div>
      ) : (
        <button type="button" onClick={() => setAdding(true)} className="w-full py-2.5 rounded-xl border-2 border-dashed border-slate-300 text-sm font-bold text-slate-600 hover:border-slate-500 flex items-center justify-center gap-1.5">
          <Plus className="w-4 h-4" /> Ajouter un autre câble
        </button>
      )}
    </div>
  );
};

// ---------------------------------------------------------------- equipment

const EquipmentStep: React.FC<{ articles: Record<string, number>; onChange: (a: Record<string, number>) => void }> = ({ articles, onChange }) => {
  const [group, setGroup] = useState<string | null>(null);
  const set = (k: string, v: number) => onChange({ ...articles, [k]: Math.max(0, v) });
  const countOf = (g: typeof EQUIPMENT_GROUPS[number]) => g.options.reduce((n, o) => n + (articles[o.key] ?? 0), 0);
  const current = EQUIPMENT_GROUPS.find(g => g.key === group);
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-3 gap-2">
        {EQUIPMENT_GROUPS.map(g => {
          const n = countOf(g);
          return (
            <button key={g.key} type="button" onClick={() => setGroup(group === g.key ? null : g.key)}
              className={`relative p-3 rounded-xl border-2 text-sm font-bold ${group === g.key ? 'border-brand-navy-900 bg-white' : n ? 'border-emerald-400 bg-emerald-50' : 'border-slate-200 bg-white hover:border-slate-400'}`}>
              {g.label}
              {n > 0 && <span className="absolute -top-2 -right-2 min-w-6 h-6 px-1.5 rounded-full bg-emerald-600 text-white text-xs flex items-center justify-center">{n}</span>}
            </button>
          );
        })}
      </div>
      {current ? (
        <div className="bg-slate-100/70 rounded-xl p-3 space-y-2">
          <div className="text-xs font-semibold text-slate-600">{current.label} : type et quantité</div>
          {current.options.map(o => (
            <div key={o.key} className="flex items-center justify-between bg-white rounded-lg px-3 py-2">
              <span className="text-sm">{o.label}</span>
              <span className="flex items-center gap-2">
                <button type="button" onClick={() => set(o.key, (articles[o.key] ?? 0) - 1)} className="w-8 h-8 rounded-full border border-slate-300 flex items-center justify-center" aria-label="Moins"><Minus className="w-4 h-4" /></button>
                <span className="w-6 text-center font-bold tabular-nums">{articles[o.key] ?? 0}</span>
                <button type="button" onClick={() => set(o.key, (articles[o.key] ?? 0) + 1)} className="w-8 h-8 rounded-full bg-brand-navy-900 text-white flex items-center justify-center" aria-label="Plus"><Plus className="w-4 h-4" /></button>
              </span>
            </div>
          ))}
        </div>
      ) : <p className="text-[11px] text-slate-500">Touchez une catégorie pour choisir le type et la quantité. Rien d’installé ? Passez à l’étape suivante.</p>}
    </div>
  );
};
