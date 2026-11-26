import React, { useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import type { ConnectRow } from '../../domain/connect/payload';
import { DC_LABELS, DC_SECTORS, fold } from '../../domain/connect/sectorRules';
import { isDegroupage } from '../../domain/connect/connectTickets';
import { sectorColor } from '../../domain/connect/colors';
import {
  AGE_BUCKETS, AGE_LABELS, DISPATCHED, STAGES, STAGE_LABELS, pilotRows, pilotStats,
  type AgeBucket, type PilotRow, type PilotStats, type Stage,
} from '../../domain/connect/pilotage';
import { AlertTriangle, ChevronDown, ChevronRight, Download, History, Phone } from 'lucide-react';

const fmt = (n: number) => n.toLocaleString('fr-FR');
const STAGE_STYLE: Record<Stage, { bar: string; text: string; chip: string }> = {
  absent: { bar: 'bg-rose-500', text: 'text-rose-700', chip: 'bg-rose-100 text-rose-800' },
  a_affecter: { bar: 'bg-brand-orange-500', text: 'text-orange-700', chip: 'bg-orange-100 text-orange-800' },
  terrain: { bar: 'bg-sky-500', text: 'text-sky-700', chip: 'bg-sky-100 text-sky-800' },
  litige: { bar: 'bg-violet-500', text: 'text-violet-700', chip: 'bg-violet-100 text-violet-800' },
  nf: { bar: 'bg-emerald-500', text: 'text-emerald-700', chip: 'bg-emerald-100 text-emerald-800' },
};

type Base = 'en cours' | 'litige' | 'ouverts';
type Activite = 'SAV' | 'Production' | 'toutes';
type Reseau = '' | 'IAM' | 'Dégroupage';
type AgeFiltre = '' | 'late' | 'ge7j';
/** What the list below shows: a group (DC or sector), a stage, an age bucket, or a quick filter. */
interface Selection { dc?: string; secteur?: string; stage?: Stage | 'dispatched' | 'notDispatched'; age?: AgeBucket; lateNotDispatched?: boolean; label: string }

const fmtAge = (h: number | null) => (h == null ? '—' : h < 24 ? `${Math.round(h)} h` : `${Math.floor(h / 24)} j ${Math.round(h % 24)} h`);

/**
 * Main dashboard: every Connect ticket in instance (official source, basis of payment) and where it is in
 * the dispatch — absent, to assign, with a technician, litige in the field, NF to close in Connect — by DC
 * and sector, with the 24 h SLA counted from the Connect reception.
 */
export const PilotagePanel: React.FC<{
  tickets: ConnectRow[];
  sectorContacts: Record<string, string[]>;
  scope: string[] | null;
  onOpenDispatchTicket: (id: string) => void;
}> = ({ tickets, sectorContacts, scope, onOpenDispatchTicket }) => {
  // SAV only (the NA tickets have their own dashboard)
  const activite: Activite = 'SAV';
  const [base, setBase] = useState<Base>('en cours');
  const [reseau, setReseau] = useState<Reseau>('');
  const [ageF, setAgeF] = useState<AgeFiltre>('');
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [sel, setSel] = useState<Selection | null>(null);
  const now = useMemo(() => new Date(), [tickets]);

  const rows = useMemo(() => pilotRows(
    tickets.filter(t => !t.horsZone && t.etat !== 'clos'
      && (base === 'ouverts' || t.etat === base)
      && t.activite === activite
      && (!reseau || (reseau === 'IAM' ? t.reseau === 'IAM' : isDegroupage(t.reseau)))),
    now,
  ).filter(r => !ageF || (ageF === 'late' ? r.late : r.age === 'ge7j')), [tickets, base, activite, reseau, ageF, now]);

  const total = useMemo(() => pilotStats(rows), [rows]);
  const dcs = useMemo(() => {
    const known = Object.keys(DC_SECTORS);
    return scope ? known.filter(d => DC_SECTORS[d].some(s => scope.includes(s))) : known;
  }, [scope]);
  const groups = useMemo(() => dcs.map(dc => {
    const inDc = rows.filter(r => fold(r.ticket.dc) === dc);
    const names = DC_SECTORS[dc].filter(s => !scope || scope.includes(s));
    const sectors = names.map(s => ({ name: s, rows: inDc.filter(r => r.ticket.secteur === s) }));
    const none = inDc.filter(r => !r.ticket.secteur);
    if (none.length) sectors.push({ name: '__none', rows: none });
    return { dc, rows: inDc, stats: pilotStats(inDc), sectors: sectors.map(s => ({ ...s, stats: pilotStats(s.rows) })) };
  }), [rows, dcs, scope]);

  const listed = useMemo(() => {
    if (!sel) return [];
    return rows.filter(r =>
      (!sel.dc || fold(r.ticket.dc) === sel.dc)
      && (!sel.secteur || (sel.secteur === '__none' ? !r.ticket.secteur : r.ticket.secteur === sel.secteur))
      && (!sel.stage || (sel.stage === 'dispatched' ? DISPATCHED.has(r.stage) : sel.stage === 'notDispatched' ? !DISPATCHED.has(r.stage) : r.stage === sel.stage))
      && (!sel.age || r.age === sel.age)
      && (!sel.lateNotDispatched || (r.late && !DISPATCHED.has(r.stage))),
    ).sort((a, b) => (b.hours ?? -1) - (a.hours ?? -1));
  }, [rows, sel]);

  // DC / sector in focus: the SLA table shows only its tickets
  const focus = { dc: sel?.dc, secteur: sel?.secteur };
  const focusLabel = focus.secteur ? (focus.secteur === '__none' ? 'Non classés' : focus.secteur) : focus.dc ? DC_LABELS[focus.dc] ?? focus.dc : null;
  const slaRows = useMemo(() => rows.filter(r =>
    (!focus.dc || fold(r.ticket.dc) === focus.dc)
    && (!focus.secteur || (focus.secteur === '__none' ? !r.ticket.secteur : r.ticket.secteur === focus.secteur))), [rows, focus.dc, focus.secteur]);
  const focusOn = (dc: string, secteur?: string) => {
    setSel({ dc, secteur, label: secteur ? (secteur === '__none' ? 'Non classés' : secteur) : DC_LABELS[dc] ?? dc });
    setTimeout(() => document.getElementById('pilotage-sla')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  };

  const pick = (s: Selection) => {
    setSel(s);
    setTimeout(() => document.getElementById('pilotage-liste')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  };
  const baseLabel = base === 'en cours' ? 'instance' : base === 'litige' ? 'litige Connect' : 'instance + litige';
  const filterLabel = ['SAV', baseLabel, reseau, ageF === 'late' ? 'hors SLA 24 h' : ageF === 'ge7j' ? '≥ 7 jours' : '']
    .filter(Boolean).join(' · ');

  const exportList = () => {
    const out = listed.map(r => ({
      'Réf': r.ticket.ref,
      'DC': r.ticket.dc,
      'Secteur': r.ticket.secteur ?? 'Non classé',
      'Activité': r.ticket.activite === 'SAV' ? 'SAV' : 'NA',
      'Réseau': r.ticket.reseau,
      'Statut Connect': r.ticket.statut,
      'Reçu le (Connect)': r.ticket.dateReception,
      'Ancienneté (h)': r.hours == null ? '' : Math.round(r.hours),
      'Étape dispatch': STAGE_LABELS[r.stage],
      'Technicien (dispatch)': r.ticket.dispatch?.technicianName ?? '',
      'Motif litige (dispatch)': r.ticket.dispatch?.litigeReason ?? '',
      'Adresse': r.ticket.adresse,
    }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(out), 'Pilotage');
    XLSX.writeFile(wb, `pilotage-${sel?.label.replace(/[^\w]+/g, '_') ?? 'selection'}-${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  return (
    <div className="space-y-4">
      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Segmented value={base} onChange={setBase} options={[['en cours', 'Instance Connect'], ['litige', 'Litige Connect'], ['ouverts', 'Instance + litige']]} />
        <Segmented value={reseau} onChange={setReseau} options={[['', 'Tous réseaux'], ['IAM', 'IAM'], ['Dégroupage', 'Dégroupage']]} />
        <Segmented value={ageF} onChange={setAgeF} options={[['', 'Toute ancienneté'], ['late', '> 24 h'], ['ge7j', '≥ 7 jours']]} />
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <Kpi label={`En ${baseLabel} Connect`} value={total.total} caption="base de paiement" onClick={() => pick({ label: 'Tous' })} />
        <Kpi label="Dispatchés" value={total.dispatched} caption={total.dispatchRate == null ? '—' : `${total.dispatchRate} % du Connect`} tone="sky"
          progress={total.dispatchRate} onClick={() => pick({ stage: 'dispatched', label: 'Dispatchés' })} />
        <Kpi label="Non dispatchés" value={total.byStage.absent + total.byStage.a_affecter}
          caption={`${fmt(total.byStage.absent)} absents · ${fmt(total.byStage.a_affecter)} à affecter`} tone="orange"
          onClick={() => pick({ stage: 'notDispatched', label: 'Non dispatchés' })} />
        <Kpi label="Hors SLA 24 h, non dispatchés" value={total.lateNotDispatched} caption={`${fmt(total.late)} au-delà de 24 h au total`} tone="rose" highlight={total.lateNotDispatched > 0}
          onClick={() => pick({ lateNotDispatched: true, label: 'Hors SLA non dispatchés' })} />
        <Kpi label="NF à clôturer dans Connect" value={total.byStage.nf} caption={total.nfRate == null ? 'paiement en attente' : `${total.nfRate} % des dispatchés`} tone="emerald"
          onClick={() => pick({ stage: 'nf', label: 'NF à clôturer' })} />
      </div>

      {/* Funnel */}
      <Funnel stats={total} onPick={s => pick({ stage: s, label: STAGE_LABELS[s] })} />

      {/* DC → sectors matrix */}
      <section className="bg-white rounded-2xl border border-slate-200/80 overflow-x-auto">
        <table className="w-full text-sm min-w-[980px]">
          <thead>
            <tr className="text-[10px] uppercase tracking-wider text-slate-400 border-b border-slate-100">
              <th className="text-left font-bold px-3 py-2">DC / secteur</th>
              <th className="text-right font-bold px-2">Connect</th>
              {STAGES.map(s => <th key={s} className={`text-right font-bold px-2 ${STAGE_STYLE[s].text}`}>{STAGE_LABELS[s]}</th>)}
              <th className="text-left font-bold px-3 w-40">% dispatché</th>
              <th className="text-right font-bold px-2 text-rose-600">Hors SLA non disp.</th>
              <th className="text-right font-bold px-2">≥ 7 j</th>
              <th className="text-left font-bold px-3">Orienteurs</th>
            </tr>
          </thead>
          <tbody>
            {groups.map(g => {
              const open = !collapsed.has(g.dc);
              const toggle = () => setCollapsed(c => { const n = new Set(c); if (n.has(g.dc)) n.delete(g.dc); else n.add(g.dc); return n; });
              return (
                <React.Fragment key={g.dc}>
                  <MatrixRow
                    label={<span className="flex items-center gap-1">
                      <button onClick={toggle} aria-label={open ? 'Replier' : 'Déplier'} className="text-slate-500 hover:text-slate-900">{open ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}</button>
                      <button onClick={() => focusOn(g.dc)} title="Voir le SLA de cette DC" className={`font-bold hover:underline ${focus.dc === g.dc && !focus.secteur ? 'text-brand-navy-700 underline' : 'text-slate-900'}`}>{DC_LABELS[g.dc] ?? g.dc}</button>
                    </span>}
                    stats={g.stats} strong
                    onPick={(extra, label) => pick({ dc: g.dc, ...extra, label: `${DC_LABELS[g.dc] ?? g.dc}${label ? ` · ${label}` : ''}` })}
                  />
                  {open && g.sectors.map(s => (
                    <MatrixRow key={s.name}
                      label={<button onClick={() => focusOn(g.dc, s.name)} title="Voir le SLA de ce secteur" className={`flex items-center gap-2 pl-6 hover:underline ${focus.secteur === s.name ? 'text-brand-navy-700 font-bold underline' : 'text-slate-700'}`}>
                        <span className="w-2 h-2 rounded-full" style={{ background: s.name === '__none' ? '#94a3b8' : sectorColor(s.name) }} />
                        {s.name === '__none' ? 'Non classés' : s.name}
                      </button>}
                      stats={s.stats}
                      contacts={s.name === '__none' ? undefined : sectorContacts[s.name] ?? []}
                      onPick={(extra, label) => pick({ dc: g.dc, secteur: s.name, ...extra, label: `${s.name === '__none' ? 'Non classés' : s.name}${label ? ` · ${label}` : ''}` })}
                    />
                  ))}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </section>

      {/* Stage × age */}
      <AgeMatrix rows={slaRows} scope={focusLabel} onReset={() => setSel(null)}
        onPick={(stage, age) => pick({ dc: focus.dc, secteur: focus.secteur, stage, age, label: `${focusLabel ? `${focusLabel} · ` : ''}${STAGE_LABELS[stage]} · ${AGE_LABELS[age]}` })} />

      {/* List */}
      <section id="pilotage-liste" className="bg-white rounded-2xl border border-slate-200/80 scroll-mt-4">
        <div className="flex flex-wrap items-center gap-2 px-4 py-3 border-b border-slate-100">
          <h3 className="text-sm font-bold text-slate-900">{sel ? `${sel.label} — ${fmt(listed.length)} ticket(s)` : 'Liste des tickets'}</h3>
          <span className="text-[11px] text-slate-500">{filterLabel} · du plus ancien au plus récent</span>
          {sel && listed.length > 0 && (
            <button onClick={exportList} className="ml-auto px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold flex items-center gap-1.5">
              <Download className="w-3.5 h-3.5" /> Exporter
            </button>
          )}
        </div>
        {!sel && <p className="px-4 py-6 text-sm text-slate-500">Cliquez sur un chiffre (indicateurs, entonnoir, tableau) pour voir les tickets correspondants.</p>}
        {sel && <PilotList rows={listed} onOpenDispatchTicket={onOpenDispatchTicket} />}
      </section>
    </div>
  );
};

// ---------------------------------------------------------------- pieces

function Segmented<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: [T, string][] }) {
  return (
    <div className="flex gap-1 p-1 bg-slate-100 rounded-xl">
      {options.map(([v, label]) => (
        <button key={v} onClick={() => onChange(v)} className={`px-3 py-1.5 rounded-lg font-bold ${value === v ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'}`}>{label}</button>
      ))}
    </div>
  );
}

const KPI_TONES = { slate: 'text-slate-900', sky: 'text-sky-700', orange: 'text-orange-600', rose: 'text-rose-600', emerald: 'text-emerald-700' };

const Kpi: React.FC<{ label: string; value: number; caption: string; tone?: keyof typeof KPI_TONES; progress?: number | null; highlight?: boolean; onClick: () => void }> =
  ({ label, value, caption, tone = 'slate', progress, highlight, onClick }) => (
    <button onClick={onClick} className={`text-left bg-white rounded-2xl border p-4 hover:border-slate-400 transition-colors ${highlight ? 'border-rose-300 ring-2 ring-rose-100' : 'border-slate-200/80'}`}>
      <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1">{highlight && <AlertTriangle className="w-3.5 h-3.5 text-rose-600" />}{label}</div>
      <div className={`text-3xl font-bold tabular-nums mt-1 ${KPI_TONES[tone]}`}>{fmt(value)}</div>
      {progress != null && <div className="h-1.5 rounded-full bg-slate-100 mt-2 overflow-hidden"><div className="h-full bg-sky-500" style={{ width: `${progress}%` }} /></div>}
      <div className="text-[11px] text-slate-500 mt-1">{caption}</div>
    </button>
  );

const Funnel: React.FC<{ stats: PilotStats; onPick: (s: Stage) => void }> = ({ stats, onPick }) => (
  <section className="bg-white rounded-2xl border border-slate-200/80 p-4 space-y-2">
    <div className="flex items-center justify-between text-xs">
      <h3 className="text-sm font-bold text-slate-900">Où en sont les tickets Connect dans le dispatch</h3>
      <span className="text-slate-500">rapprochement sur le numéro de ticket</span>
    </div>
    <div className="flex h-7 rounded-lg overflow-hidden bg-slate-100">
      {STAGES.map(s => {
        const n = stats.byStage[s];
        return n ? (
          <button key={s} onClick={() => onPick(s)} className={`${STAGE_STYLE[s].bar} text-white text-[11px] font-bold hover:opacity-90 min-w-6`} style={{ width: `${(n / stats.total) * 100}%` }} title={`${STAGE_LABELS[s]} : ${n}`}>
            {n / stats.total > 0.06 ? fmt(n) : ''}
          </button>
        ) : null;
      })}
    </div>
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
      {STAGES.map(s => (
        <button key={s} onClick={() => onPick(s)} className="flex items-center gap-1.5 hover:underline">
          <span className={`w-2.5 h-2.5 rounded-sm ${STAGE_STYLE[s].bar}`} />{STAGE_LABELS[s]} <b className="tabular-nums">{fmt(stats.byStage[s])}</b>
          <span className="text-slate-400">{stats.total ? `${Math.round((stats.byStage[s] / stats.total) * 100)} %` : ''}</span>
        </button>
      ))}
    </div>
  </section>
);

type PickExtra = Pick<Selection, 'stage' | 'lateNotDispatched' | 'age'>;

const MatrixRow: React.FC<{ label: React.ReactNode; stats: PilotStats; strong?: boolean; contacts?: string[]; onPick: (extra: PickExtra, label: string) => void }> =
  ({ label, stats, strong, contacts, onPick }) => {
    const cell = (n: number, extra: PickExtra, l: string, cls: string) => (
      <td className="px-1 text-right">
        <button onClick={() => onPick(extra, l)} disabled={!n} className={`w-full text-right px-1.5 py-1 rounded-md tabular-nums hover:bg-slate-100 disabled:hover:bg-transparent ${n ? cls : 'text-slate-300'}`}>{fmt(n)}</button>
      </td>
    );
    const rate = stats.dispatchRate;
    return (
      <tr className={strong ? 'border-t border-slate-200 bg-slate-50/60' : 'border-t border-slate-50'}>
        <td className="px-3 py-1.5">{label}</td>
        {cell(stats.total, {}, '', strong ? 'font-bold text-slate-900' : 'font-semibold text-slate-900')}
        {STAGES.map(s => <React.Fragment key={s}>{cell(stats.byStage[s], { stage: s }, STAGE_LABELS[s], `${STAGE_STYLE[s].text} ${strong ? 'font-bold' : 'font-semibold'}`)}</React.Fragment>)}
        <td className="px-3">
          {stats.total ? (
            <div className="flex items-center gap-2">
              <div className="flex-1 h-2 rounded-full bg-slate-100 overflow-hidden flex">
                <div className="h-full bg-sky-500" style={{ width: `${rate}%` }} />
              </div>
              <span className={`text-xs font-bold tabular-nums w-9 text-right ${rate! >= 90 ? 'text-emerald-700' : rate! >= 60 ? 'text-amber-700' : 'text-rose-600'}`}>{rate} %</span>
            </div>
          ) : <span className="text-slate-300 text-xs">—</span>}
        </td>
        {cell(stats.lateNotDispatched, { lateNotDispatched: true }, 'Hors SLA non dispatchés', 'text-rose-600 font-bold')}
        {cell(stats.ge7j, { age: 'ge7j' }, '≥ 7 jours', 'text-amber-700 font-semibold')}
        <td className="px-3 text-[11px] text-slate-500">
          {contacts && (contacts.length ? <span className="flex items-center gap-1"><Phone className="w-3 h-3" />{contacts.join(', ')}</span> : <span className="text-amber-700">Aucun orienteur</span>)}
        </td>
      </tr>
    );
  };

const AgeMatrix: React.FC<{ rows: PilotRow[]; scope: string | null; onReset: () => void; onPick: (stage: Stage, age: AgeBucket) => void }> = ({ rows, scope, onReset, onPick }) => {
  const buckets = AGE_BUCKETS.filter(a => a !== 'inconnu' || rows.some(r => r.age === 'inconnu'));
  const count = (s: Stage, a: AgeBucket) => rows.filter(r => r.stage === s && r.age === a).length;
  return (
    <section id="pilotage-sla" className="bg-white rounded-2xl border border-slate-200/80 p-4 overflow-x-auto scroll-mt-4">
      <div className="flex flex-wrap items-center gap-2 mb-2">
        <h3 className="text-sm font-bold text-slate-900">Ancienneté depuis la réception Connect (SLA 24 h) — {scope ?? 'toutes les DC'}</h3>
        <span className="text-xs text-slate-500">{rows.length.toLocaleString('fr-FR')} tickets</span>
        {scope
          ? <button onClick={onReset} className="ml-auto px-2.5 py-1 rounded-lg bg-slate-100 text-xs font-semibold">Voir toutes les DC</button>
          : <span className="ml-auto text-[11px] text-slate-500">Cliquez sur une DC ou un secteur du tableau pour filtrer</span>}
      </div>
      <table className="w-full text-sm min-w-[600px]">
        <thead>
          <tr className="text-[10px] uppercase tracking-wider text-slate-400">
            <th className="text-left font-bold pb-1" />
            {buckets.map(a => <th key={a} className={`text-right font-bold pb-1 px-2 ${a === 'lt24' ? 'text-emerald-700' : a === 'ge7j' ? 'text-rose-600' : ''}`}>{AGE_LABELS[a]}</th>)}
          </tr>
        </thead>
        <tbody>
          {STAGES.map(s => (
            <tr key={s} className="border-t border-slate-50">
              <td className="py-1 text-xs font-semibold"><span className={`px-2 py-0.5 rounded-full ${STAGE_STYLE[s].chip}`}>{STAGE_LABELS[s]}</span></td>
              {buckets.map(a => {
                const n = count(s, a);
                const alarm = n > 0 && a !== 'lt24' && !DISPATCHED.has(s);
                return (
                  <td key={a} className="px-1 text-right">
                    <button disabled={!n} onClick={() => onPick(s, a)}
                      className={`w-full text-right px-2 py-1 rounded-md tabular-nums font-semibold ${!n ? 'text-slate-300' : alarm ? 'bg-rose-50 text-rose-700 hover:bg-rose-100' : 'text-slate-800 hover:bg-slate-100'}`}>{fmt(n)}</button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-[11px] text-slate-500 mt-2">En rouge : tickets non dispatchés au-delà de 24 h.</p>
    </section>
  );
};

const PilotList: React.FC<{ rows: PilotRow[]; onOpenDispatchTicket: (id: string) => void }> = ({ rows, onOpenDispatchTicket }) => {
  const shown = rows.slice(0, 300);
  if (!rows.length) return <p className="px-4 py-6 text-sm text-slate-500">Aucun ticket.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs min-w-[900px]">
        <thead>
          <tr className="text-[10px] uppercase tracking-wider text-slate-400 text-left">
            <th className="font-bold px-4 py-2">Réf</th>
            <th className="font-bold px-2">Secteur</th>
            <th className="font-bold px-2">Réseau</th>
            <th className="font-bold px-2 text-right">Ancienneté</th>
            <th className="font-bold px-2">Statut Connect</th>
            <th className="font-bold px-2">Dispatch</th>
            <th className="font-bold px-2">Technicien</th>
            <th className="font-bold px-2">Adresse</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {shown.map(r => {
            const t = r.ticket;
            return (
              <tr key={t.ref} className="border-t border-slate-50 hover:bg-slate-50/60">
                <td className="px-4 py-1.5 font-mono font-semibold text-slate-900">{t.ref}<span className="ml-1 text-[10px] font-sans text-slate-400">{t.activite === 'SAV' ? 'SAV' : 'NA'}</span></td>
                <td className="px-2">{t.secteur ?? <span className="text-amber-700">Non classé</span>}</td>
                <td className="px-2">{t.reseau}</td>
                <td className={`px-2 text-right tabular-nums font-semibold ${r.late && !DISPATCHED.has(r.stage) ? 'text-rose-600' : r.late ? 'text-amber-700' : 'text-slate-700'}`}>{fmtAge(r.hours)}</td>
                <td className="px-2 text-slate-600">{t.statut}</td>
                <td className="px-2"><span className={`px-2 py-0.5 rounded-full font-semibold whitespace-nowrap ${STAGE_STYLE[r.stage].chip}`}>{STAGE_LABELS[r.stage]}</span>
                  {t.dispatch?.litigeReason && r.stage === 'litige' && <span className="ml-1 text-slate-500">{t.dispatch.litigeReason}</span>}</td>
                <td className="px-2 text-slate-700">{t.dispatch?.technicianName ?? '—'}</td>
                <td className="px-2 text-slate-500 max-w-80 truncate" title={t.adresse}>{t.adresse}</td>
                <td className="px-2">
                  {t.dispatch && (
                    <button onClick={() => onOpenDispatchTicket(t.dispatch!.id)} className="p-1 rounded-md text-slate-400 hover:text-slate-900 hover:bg-slate-100" title="Historique dans le dispatch">
                      <History className="w-4 h-4" />
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {rows.length > shown.length && <p className="px-4 py-2 text-[11px] text-slate-500">300 premiers affichés sur {fmt(rows.length)} — utilisez « Exporter » pour la liste complète.</p>}
    </div>
  );
};
