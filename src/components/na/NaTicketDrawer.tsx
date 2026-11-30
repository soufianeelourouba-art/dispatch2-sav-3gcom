import React, { useMemo, useState } from 'react';
import { naPost } from '../../services/api';
import type { NaRow, NaTechnician } from '../../domain/na/payload';
import {
  BLOCAGE_CATEGORIE_LABELS, BLOCAGE_MOTIFS, blocageLabel, LITIGE_ACTION_LABELS, LITIGE_STATE_LABELS, NA_STAGES, NA_STAGE_LABELS, NF_TYPE_LABELS,
  canTake,
  type BlocageCategorie, type LitigeActionKind, type NaHistoryEntry, type NaStage,
} from '../../domain/na/naFollowUp';
import { LITIGE_CHIP } from './naStyles';
import { DC_LABELS, DC_SECTORS } from '../../domain/connect/sectorRules';
import { attenteText } from './naParts';
import { NfWizard } from './NfWizard';
import { Chip, NextButton, NfSummary } from './naParts';
import { AlertTriangle, ArrowRightLeft, Check, CheckCircle2, ChevronDown, ChevronRight, Clock, Lock, OctagonAlert, X } from 'lucide-react';

const input = 'w-full border border-slate-300 rounded-lg px-2.5 py-2 text-sm bg-white';
const stepIndex = (s: NaStage) => NA_STAGES.indexOf(s);
/** The steps of the timeline, after "non affecté". */
const STEPS: { stage: NaStage; title: string }[] = [
  { stage: 'affecte', title: 'Affectation des équipes' },
  { stage: 'rdv', title: 'RDV avec le client' },
  { stage: 'tirage', title: 'Tirage du câble' },
  { stage: 'raccordement', title: 'Raccordement' },
  { stage: 'nf', title: 'NF : ce qui a été installé' },
];

/** The last entry of the history for a step of the timeline. */
function entryFor(history: NaHistoryEntry[], stage: NaStage): NaHistoryEntry | undefined {
  return [...history].reverse().find(h =>
    stage === 'affecte' ? h.kind === 'equipes' : stage === 'nf' ? h.kind === 'nf' : h.kind === 'avancement' && h.text.startsWith(NA_STAGE_LABELS[stage]));
}

/**
 * One NA ticket: Connect data, the litige action when Connect says "litige", and the timeline from the
 * assignment of the teams to the NF. The manager sees it read-only.
 */
export const NaTicketDrawer: React.FC<{ row: NaRow; technicians: NaTechnician[]; readOnly: boolean; onClose: () => void; onSaved: () => Promise<void> }> =
  ({ row, technicians, readOnly, onClose, onSaved }) => {
    const f = row.followUp;
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [ok, setOk] = useState<string | null>(null);
    const [showHistory, setShowHistory] = useState(false);
    const current = stepIndex(f.stage);
    // The step opened: the next one to do
    const [openStep, setOpenStep] = useState<NaStage | null>(readOnly || row.etat === 'litige' ? null : (STEPS.find(s => stepIndex(s.stage) > current)?.stage ?? null));

    const act = async (body: Record<string, unknown>, done: string, next?: NaStage | null) => {
      setBusy(true);
      setError(null);
      setOk(null);
      try {
        await naPost({ ref: row.ref, ...body });
        await onSaved();
        setOk(done);
        if (next !== undefined) setOpenStep(next);
        return true;
      } catch (e: any) {
        setError(e?.message || 'Enregistrement impossible.');
        return false;
      } finally {
        setBusy(false);
      }
    };

    return (
      <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/30" onClick={onClose}>
        <div className="w-full max-w-xl h-full bg-slate-50 overflow-y-auto shadow-2xl" onClick={e => e.stopPropagation()}>
          <div className="sticky top-0 z-10 bg-white border-b border-slate-200 px-5 py-3 flex items-start gap-3">
            <div className="flex-1 min-w-0">
              <div className="font-mono font-bold text-lg text-slate-900">{row.ref}</div>
              <div className="text-xs text-slate-500 truncate">{row.reseau} · {row.secteur ?? 'Non classé'} · reçu le {row.dateReception} · {row.statut}</div>
            </div>
            {readOnly && <span className="flex items-center gap-1 text-[11px] text-slate-500 mt-1"><Lock className="w-3 h-3" />Lecture seule</span>}
            <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-100" aria-label="Fermer"><X className="w-5 h-5" /></button>
          </div>

          <div className="p-5 space-y-4 text-sm">
            {error && <div className="flex gap-2 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl px-3 py-2 text-xs"><AlertTriangle className="w-4 h-4 shrink-0" />{error}</div>}
            {ok && <div className="flex gap-2 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl px-3 py-2 text-xs"><CheckCircle2 className="w-4 h-4 shrink-0" />{ok}</div>}

            <div className="text-xs text-slate-600 bg-white border border-slate-200 rounded-xl p-3 space-y-1">
              <div>{row.adresse}</div>
              <div>SRO <b>{row.sro || '—'}</b> · PCO <b>{row.pco || '—'}</b> · Étape Connect : {row.etape || '—'}</div>
              <div className="flex items-center gap-1.5 text-slate-900"><Clock className="w-3.5 h-3.5 text-amber-600" /><span>En attente depuis <b>{attenteText(row)}</b> (Connect)</span></div>
              {row.secteurNote && <div className="flex items-center gap-1.5 text-violet-700"><ArrowRightLeft className="w-3.5 h-3.5" />{row.secteurNote}</div>}
            </div>

            {row.etat === 'litige' && <LitigeCard row={row} readOnly={readOnly} busy={busy} act={act} />}
            {f.stage !== 'nf' && (!readOnly || f.blocage) && <BlocageCard row={row} readOnly={readOnly} busy={busy} act={act} />}

            {/* Timeline */}
            <ol className="relative space-y-3">
              {STEPS.map((s, i) => {
                const done = stepIndex(s.stage) <= current;
                const entry = entryFor(f.history, s.stage);
                const isOpen = openStep === s.stage && !readOnly;
                const reachable = !readOnly && f.stage !== 'nf' && row.etat === 'en cours' && (s.stage === 'affecte' || !!(f.cablage || f.realisable));
                return (
                  <li key={s.stage} className={`bg-white rounded-xl border ${isOpen ? 'border-brand-navy-700 ring-2 ring-brand-navy-700/10' : 'border-slate-200'}`}>
                    <button disabled={!reachable} onClick={() => setOpenStep(isOpen ? null : s.stage)} className="w-full flex items-center gap-3 px-3 py-2.5 text-left disabled:cursor-default">
                      <span className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold shrink-0 ${done ? 'bg-emerald-500 text-white' : isOpen ? 'bg-brand-navy-900 text-white' : 'bg-slate-100 text-slate-500'}`}>
                        {done ? <Check className="w-4 h-4" /> : i + 1}
                      </span>
                      <span className="flex-1 min-w-0">
                        <span className="block font-bold text-slate-900">{s.title}</span>
                        <span className="block text-[11px] text-slate-500 truncate">
                          {s.stage === 'affecte' && (f.cablage || f.realisable) ? [f.cablage && `Câblage : ${f.cablage.name}`, f.realisable && `Réalisable : ${f.realisable.name}`].filter(Boolean).join(' · ')
                            : s.stage === 'rdv' && f.rdvDate ? `RDV le ${f.rdvDate.replace('T', ' à ')}`
                            : s.stage === 'nf' && f.nf ? `${NF_TYPE_LABELS[f.nf.type]} du ${f.nf.date.split('-').reverse().join('/')}`
                            : entry ? entry.text : done ? 'Étape passée' : 'À faire'}
                          {entry && <> · {new Date(entry.at).toLocaleDateString('fr-FR')} par {entry.by}</>}
                        </span>
                      </span>
                      {reachable && (isOpen ? <ChevronDown className="w-4 h-4 text-slate-400" /> : <ChevronRight className="w-4 h-4 text-slate-400" />)}
                    </button>
                    {isOpen && (
                      <div className="px-3 pb-3 border-t border-slate-100 pt-3">
                        {s.stage === 'affecte' && <TeamsStep row={row} technicians={technicians} busy={busy} onSave={(c, r) => act({ action: 'TEAMS', cablage: c, realisable: r }, 'Équipes enregistrées.', 'rdv')} />}
                        {(s.stage === 'rdv' || s.stage === 'tirage' || s.stage === 'raccordement') && (
                          <ProgressStep stage={s.stage} busy={busy} initialRdv={f.rdvDate ?? ''}
                            onSave={(comment, rdvDate) => act({ action: 'PROGRESS', stage: s.stage, comment, rdvDate }, `${NA_STAGE_LABELS[s.stage]} enregistré.`, STEPS[i + 1].stage)}
                            onSkip={() => setOpenStep(STEPS[i + 1].stage)} />
                        )}
                        {s.stage === 'nf' && <NfWizard row={row} busy={busy} onSubmit={report => act({ action: 'NF', report }, 'NF enregistré.', null)} />}
                      </div>
                    )}
                    {s.stage === 'nf' && f.nf && <div className="px-3 pb-3"><NfSummary report={f.nf} /></div>}
                  </li>
                );
              })}
            </ol>
            {!readOnly && row.etat === 'en cours' && !(f.cablage || f.realisable) && <p className="text-[11px] text-slate-500">Commencez par affecter une équipe : les étapes suivantes s’ouvrent ensuite.</p>}

            <section className="bg-white rounded-xl border border-slate-200">
              <button onClick={() => setShowHistory(v => !v)} className="w-full flex items-center justify-between px-3 py-2.5 text-xs font-bold uppercase tracking-wider text-slate-500">
                Historique ({f.history.length}) {showHistory ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
              </button>
              {showHistory && (
                <ul className="px-3 pb-3 space-y-1.5 text-xs">
                  {!f.history.length && <li className="text-slate-500">Aucune saisie.</li>}
                  {[...f.history].reverse().map((h, i) => <li key={i} className="flex gap-2"><span className="text-slate-400 whitespace-nowrap">{new Date(h.at).toLocaleString('fr-FR')}</span><span><b>{h.by}</b> · {h.text}</span></li>)}
                </ul>
              )}
            </section>
          </div>
        </div>
      </div>
    );
  };

// ---------------------------------------------------------------- steps

const TeamsStep: React.FC<{ row: NaRow; technicians: NaTechnician[]; busy: boolean; onSave: (cablage: string | null, realisable: string | null) => void }> = ({ row, technicians, busy, onSave }) => {
  const [cablage, setCablage] = useState(row.followUp.cablage?.id ?? '');
  const [realisable, setRealisable] = useState(row.followUp.realisable?.id ?? '');
  // Teams of the ticket's sector first
  const teams = useMemo(() => [...technicians].sort((a, b) => Number(b.connectName === row.secteur) - Number(a.connectName === row.secteur) || a.name.localeCompare(b.name)), [technicians, row.secteur]);
  if (!technicians.length) return <p className="text-xs text-amber-700">Aucune équipe NA : créez-les dans « Techniciens » en choisissant l’activité NA.</p>;
  const picker = (slot: 'cablage' | 'realisable', value: string, set: (v: string) => void) => (
    <div>
      <div className="text-xs font-semibold text-slate-600 mb-1">{slot === 'cablage' ? 'Équipe câblage (sortie PCO)' : 'Équipe réalisable (branchement)'}</div>
      <div className="flex flex-wrap gap-1.5">
        <Chip on={!value} onClick={() => set('')}>Aucune</Chip>
        {teams.filter(t => canTake(t.competences, slot)).map(t => (
          <Chip key={t.id} on={value === t.id} onClick={() => set(t.id)}>{t.name}{t.connectName !== row.secteur && <span className="opacity-60"> · {t.connectName ?? '?'}</span>}</Chip>
        ))}
      </div>
    </div>
  );
  return (
    <div className="space-y-3">
      {picker('cablage', cablage, setCablage)}
      {picker('realisable', realisable, setRealisable)}
      <p className="text-[11px] text-slate-500">Une même équipe peut prendre les deux si elle a les deux compétences.</p>
      <NextButton disabled={busy || (!cablage && !realisable)} onClick={() => onSave(cablage || null, realisable || null)}>Enregistrer et continuer</NextButton>
    </div>
  );
};

const ProgressStep: React.FC<{ stage: NaStage; busy: boolean; initialRdv: string; onSave: (comment: string, rdvDate: string) => void; onSkip: () => void }> = ({ stage, busy, initialRdv, onSave, onSkip }) => {
  const [comment, setComment] = useState('');
  const [rdv, setRdv] = useState(initialRdv);
  return (
    <div className="space-y-2">
      {stage === 'rdv' && <label className="block text-xs font-semibold text-slate-600">Date et heure du RDV<input type="datetime-local" value={rdv} onChange={e => setRdv(e.target.value)} className={`${input} mt-1`} /></label>}
      <textarea value={comment} onChange={e => setComment(e.target.value)} rows={2} className={input}
        placeholder={stage === 'rdv' ? 'Commentaire (client joint, accès…)' : stage === 'tirage' ? 'Commentaire (mètres tirés, blocage…)' : 'Commentaire (soudure, test, mise en service…)'} />
      <div className="flex items-center gap-2">
        <NextButton disabled={busy || (stage === 'rdv' && !rdv)} onClick={() => onSave(comment, rdv)}>Valider « {NA_STAGE_LABELS[stage]} »</NextButton>
        <button onClick={onSkip} className="text-xs text-slate-500 hover:text-slate-900 underline">Passer cette étape</button>
      </div>
    </div>
  );
};

const LitigeCard: React.FC<{ row: NaRow; readOnly: boolean; busy: boolean; act: (b: Record<string, unknown>, done: string) => Promise<boolean> }> = ({ row, readOnly, busy, act }) => {
  const a = row.followUp.litigeAction;
  const [kind, setKind] = useState<LitigeActionKind>('recyclage');
  const [comment, setComment] = useState('');
  const [dueDate, setDueDate] = useState('');
  return (
    <section className="rounded-xl border p-3 bg-rose-50/60 border-rose-200">
      <h4 className="text-xs font-bold uppercase tracking-wider mb-2 text-rose-700">Litige Connect{readOnly ? '' : ' — action obligatoire'}</h4>
      <div className="flex flex-wrap items-center gap-2 text-xs mb-2">
        <span className={`px-2 py-0.5 rounded-full font-bold ${LITIGE_CHIP[row.litigeState!]}`}>{LITIGE_STATE_LABELS[row.litigeState!]}</span>
        <span>Motif IAM : <b>{row.motif}</b></span>
      </div>
      {a && (
        <div className="text-xs bg-white border border-slate-200 rounded-lg p-2 mb-2">
          <b>{LITIGE_ACTION_LABELS[a.kind]}</b>{a.dueDate ? ` pour le ${a.dueDate.split('-').reverse().join('/')}` : ''} — {a.comment}
          <span className="text-slate-500"> ({a.by}, {new Date(a.at).toLocaleString('fr-FR')})</span>
        </div>
      )}
      {!readOnly && (
        <>
          <p className="text-xs text-slate-600 mb-2">Litige levable : demandez à IAM de <b>recycler</b> le ticket (il repasse en instance). Sinon, demandez à l’agent IAM de l’<b>annuler</b>.</p>
          <div className="flex flex-wrap gap-1.5 mb-2">
            {(Object.keys(LITIGE_ACTION_LABELS) as LitigeActionKind[]).map(k => <Chip key={k} on={kind === k} onClick={() => setKind(k)}>{LITIGE_ACTION_LABELS[k]}</Chip>)}
          </div>
          {kind === 'traitement' && <label className="block text-xs mb-2">Date prévue de traitement <input type="date" value={dueDate} onChange={e => setDueDate(e.target.value)} className={input} /></label>}
          <textarea value={comment} onChange={e => setComment(e.target.value)} rows={2} className={input} placeholder="Commentaire obligatoire : ce qui a été fait, avec qui chez IAM, n° de demande…" />
          <button disabled={busy || comment.trim().length < 5 || (kind === 'traitement' && !dueDate)}
            onClick={() => void act({ action: 'LITIGE_ACTION', kind, comment, dueDate }, 'Action enregistrée.').then(s => s && setComment(''))}
            className="mt-2 px-3 py-2 rounded-lg bg-rose-600 text-white text-xs font-bold disabled:opacity-40">Enregistrer l’action</button>
        </>
      )}
    </section>
  );
};



// ---------------------------------------------------------------- blocking point / wrong sector

type BlocageChoice = BlocageCategorie | 'secteur';
const CHOICES: { key: BlocageChoice; label: string }[] = [
  { key: 'technique', label: 'Litige technique' },
  { key: 'commercial', label: 'Litige commercial' },
  { key: 'secteur', label: 'Pas dans mon secteur' },
  { key: 'autre', label: 'Autre' },
];

/**
 * The orienteur declares what blocks the ticket (technical, commercial, another reason) or sends it to the
 * right sector. The manager sees the blocking point read-only.
 */
const BlocageCard: React.FC<{ row: NaRow; readOnly: boolean; busy: boolean; act: (b: Record<string, unknown>, done: string) => Promise<boolean> }> = ({ row, readOnly, busy, act }) => {
  const b = row.followUp.blocage;
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<BlocageChoice | null>(null);
  const [motif, setMotif] = useState('');
  const [autre, setAutre] = useState('');
  const [secteur, setSecteur] = useState('');
  const [comment, setComment] = useState('');
  const reset = () => { setOpen(false); setChoice(null); setMotif(''); setAutre(''); setSecteur(''); setComment(''); };
  const valid = choice === 'secteur' ? !!secteur
    : choice ? blocageLabel(choice, choice === 'autre' ? 'autre' : motif, autre) != null : false;
  const save = async () => {
    if (!choice) return;
    const done = choice === 'secteur'
      ? await act({ action: 'REORIENT', secteur, comment }, `Ticket envoyé au secteur ${secteur}.`)
      : await act({ action: 'BLOCAGE', categorie: choice, motif: choice === 'autre' ? 'autre' : motif, autre, comment }, 'Point bloquant enregistré.');
    if (done) reset();
  };

  return (
    <section className={`rounded-xl border p-3 ${b ? 'bg-amber-50/70 border-amber-300' : 'bg-white border-slate-200'}`}>
      <div className="flex items-center gap-2">
        <OctagonAlert className={`w-4 h-4 ${b ? 'text-amber-600' : 'text-slate-400'}`} />
        <h4 className="text-xs font-bold uppercase tracking-wider text-slate-600 flex-1">Point bloquant</h4>
        {!readOnly && !open && (
          <button onClick={() => setOpen(true)} className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white text-xs font-bold hover:bg-slate-50">
            {b ? 'Modifier' : 'Signaler un blocage / mauvais secteur'}
          </button>
        )}
      </div>
      {b ? (
        <div className="mt-2 text-xs">
          <span className="px-2 py-0.5 rounded-full bg-amber-200 text-amber-900 font-bold mr-1.5">{BLOCAGE_CATEGORIE_LABELS[b.categorie]}</span>
          <b>{b.label}</b>{b.comment ? <> — {b.comment}</> : null}
          <div className="text-slate-500 mt-1">{b.by}, {new Date(b.at).toLocaleString('fr-FR')}</div>
          {!readOnly && !open && (
            <button disabled={busy} onClick={() => void act({ action: 'BLOCAGE_LEVE', comment: '' }, 'Point bloquant levé.')}
              className="mt-2 px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-bold disabled:opacity-40">Blocage levé</button>
          )}
        </div>
      ) : !open && <p className="mt-1 text-[11px] text-slate-500">Aucun blocage déclaré.</p>}

      {open && (
        <div className="mt-3 space-y-3 text-xs">
          <div className="flex flex-wrap gap-1.5">
            {CHOICES.map(c => <Chip key={c.key} on={choice === c.key} onClick={() => { setChoice(c.key); setMotif(''); setAutre(''); }}>{c.label}</Chip>)}
          </div>
          {(choice === 'technique' || choice === 'commercial') && (
            <div className="flex flex-wrap gap-1.5">
              {BLOCAGE_MOTIFS[choice].map(m => <Chip key={m.key} on={motif === m.key} onClick={() => setMotif(m.key)}>{m.label}</Chip>)}
              <Chip on={motif === 'autre'} onClick={() => setMotif('autre')}>Autre…</Chip>
            </div>
          )}
          {(choice === 'autre' || motif === 'autre') && (
            <input value={autre} onChange={e => setAutre(e.target.value)} className={input} placeholder="Motif (ce qui bloque le ticket)" maxLength={120} />
          )}
          {choice === 'secteur' && (
            <div className="space-y-2">
              <p className="text-slate-600">Le ticket sera envoyé au secteur choisi et sortira de votre liste. Ce choix est gardé même après un nouvel import Connect.</p>
              {Object.entries(DC_SECTORS).map(([dc, list]) => (
                <div key={dc}>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">{DC_LABELS[dc] ?? dc}</div>
                  <div className="flex flex-wrap gap-1.5">
                    {list.map(name => (
                      <Chip key={name} on={secteur === name} onClick={() => name !== row.secteur && setSecteur(name)}>
                        {name}{name === row.secteur && <span className="opacity-60"> · actuel</span>}
                      </Chip>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
          {choice && (
            <>
              <textarea value={comment} onChange={e => setComment(e.target.value)} rows={2} className={input}
                placeholder={choice === 'secteur' ? 'Commentaire (pourquoi ce secteur)' : 'Commentaire (détails, qui relancer…)'} />
              <div className="flex items-center gap-2">
                <NextButton disabled={busy || !valid} onClick={() => void save()}>{choice === 'secteur' ? `Envoyer au secteur ${secteur || '…'}` : 'Enregistrer le blocage'}</NextButton>
                <button onClick={reset} className="text-slate-500 hover:text-slate-900 underline">Annuler</button>
              </div>
            </>
          )}
          {!choice && <button onClick={reset} className="text-slate-500 hover:text-slate-900 underline">Annuler</button>}
        </div>
      )}
    </section>
  );
};
