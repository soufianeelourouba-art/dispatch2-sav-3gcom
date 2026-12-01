import React, { useCallback, useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import type { User } from '../../types';
import { naDashboard, naPost } from '../../services/api';
import type { NaDashboard, NaRow } from '../../domain/na/payload';
import {
  BLOCAGE_CATEGORIE_LABELS, naCategorie, LITIGE_ACTION_LABELS, LITIGE_ALERT_STATES, LITIGE_STATE_LABELS, NA_STAGES, NA_STAGE_LABELS, type LitigeState, type NaStage,
} from '../../domain/na/naFollowUp';
import { DC_LABELS, DC_SECTORS, fold } from '../../domain/connect/sectorRules';
import { sectorColor } from '../../domain/connect/colors';
import { ageHours } from '../../domain/connect/pilotage';
import { NaTicketDrawer } from './NaTicketDrawer';
import { EligibilityPanel } from '../connect/EligibilityPanel';
import { ConnectImportPanel } from '../connect/ConnectImportPanel';
import { LITIGE_CHIP, STAGE_CHIP } from './naStyles';
import { AlertTriangle, ChevronDown, ChevronRight, Download, Phone, RefreshCw, Search, X } from 'lucide-react';
import { NetworkCompare, OrienteursActivity, TeamsActivity } from './NaActivity';
import { attenteText } from './naParts';

const fmt = (n: number) => n.toLocaleString('fr-FR');
const fmtAge = (h: number | null) => (h == null ? '—' : h < 24 ? `${Math.round(h)} h` : `${Math.floor(h / 24)} j`);

type EtatF = 'en cours' | 'litige' | 'tous';
interface Filter { etat: EtatF; dc: string | null; secteur: string | null; stage: NaStage | null; litige: LitigeState | 'alerte' | null; bloque: boolean; pending: boolean; reseau: '' | 'IAM' | 'Dégroupage'; search: string }
const NO_FILTER: Filter = { etat: 'tous', dc: null, secteur: null, stage: null, litige: null, bloque: false, pending: false, reseau: '', search: '' };

/** DC of a ticket: the DC of its sector (a ticket sent to a sector of another DC follows it), else Connect's. */
const DC_OF_SECTOR = new Map(Object.entries(DC_SECTORS).flatMap(([dc, list]) => list.map(sct => [sct, dc] as const)));
const dcOf = (r: NaRow) => (r.secteur && DC_OF_SECTOR.get(r.secteur)) || fold(r.dc);

interface Stats {
  instance: number; byStage: Record<NaStage, number>; litiges: number; byLitige: Record<LitigeState, number>; alertes: number;
  /** Litiges orienteur: at our place in Connect, blocking point declared in the app (to report in Connect) */
  bloques: number;
  bloquesIam: number;
  /** Blocking point or NF typed before the latest export, not reported in Connect yet */
  nonRenseignes: number;
  /** IAM / unbundling split */
  instanceIam: number; litigesIam: number;
}
function stats(rows: NaRow[]): Stats {
  const byStage = Object.fromEntries(NA_STAGES.map(s => [s, 0])) as Record<NaStage, number>;
  const byLitige = { sans_action: 0, en_attente_iam: 0, iam_sans_reponse: 0, en_traitement: 0, traitement_retard: 0 } as Record<LitigeState, number>;
  let instance = 0, litiges = 0, alertes = 0, instanceIam = 0, litigesIam = 0, bloques = 0, bloquesIam = 0, nonRenseignes = 0;
  for (const r of rows) {
    const iam = r.reseau === 'IAM';
    if (r.pendingConnect) nonRenseignes++;
    const cat = naCategorie(r);
    if (cat === 'litige_orienteur') {
      bloques++;
      if (iam) bloquesIam++;
    } else if (cat === 'litige_connect') {
      litiges++;
      if (iam) litigesIam++;
      byLitige[r.litigeState!]++;
      if (LITIGE_ALERT_STATES.has(r.litigeState!)) alertes++;
    } else {
      instance++;
      if (iam) instanceIam++;
      byStage[r.followUp.stage]++;
    }
  }
  return { instance, byStage, litiges, byLitige, alertes, instanceIam, litigesIam, bloques, bloquesIam, nonRenseignes };
}
const split = (all: number, iam: number) => `IAM ${fmt(iam)} · Dégroupage ${fmt(all - iam)}`;
type Reseau = '' | 'IAM' | 'Dégroupage';
const inReseau = (r: NaRow, reseau: Reseau) => !reseau || (reseau === 'IAM' ? r.reseau === 'IAM' : r.reseau !== 'IAM');

/**
 * "Suivi NA": the open NA tickets of Connect (official source), with the daily follow-up typed by the
 * orienteurs — teams, progress, NF report — and the pressure on litiges (action required, IAM chased).
 */
export const NaView: React.FC<{ currentUser: User }> = () => {
  const [data, setData] = useState<NaDashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>(NO_FILTER);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<string | null>(null);
  const [limit, setLimit] = useState(100);
  useEffect(() => setLimit(100), [filter]);
  const [exportRange, setExportRange] = useState<{ from: string; to: string } | null>(null);
  // Eligibility of addresses (KMZ coverage): NA only
  const [page, setPage] = useState<'dashboard' | 'eligibility' | 'import'>('dashboard');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await naDashboard());
    } catch (e: any) {
      setError(e?.message || 'Chargement impossible.');
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const now = useMemo(() => new Date(), [data]);
  // The network filter applies to the whole dashboard
  const [reseau, setReseau] = useState<Reseau>('');
  const allRows = data?.rows ?? [];
  const rows = useMemo(() => allRows.filter(r => inReseau(r, reseau)), [allRows, reseau]);
  // Manager: read-only, except the sectors he follows himself (data.editable)
  const readOnly = !!data?.isManager;
  const rowReadOnly = (r: NaRow) => !!data?.editable && !(r.secteur && data.editable.includes(r.secteur));
  const total = useMemo(() => stats(rows), [rows]);
  const dcs = useMemo(() => {
    const known = Object.keys(DC_SECTORS);
    return data?.scope ? known.filter(d => DC_SECTORS[d].some(s => data.scope!.includes(s))) : known;
  }, [data?.scope]);
  const groups = useMemo(() => dcs.map(dc => {
    const inDc = rows.filter(r => dcOf(r) === dc);
    const names = DC_SECTORS[dc].filter(s => !data?.scope || data.scope.includes(s));
    const sectors = names.map(s => ({ name: s, stats: stats(inDc.filter(r => r.secteur === s)) }));
    const none = inDc.filter(r => !r.secteur);
    if (none.length) sectors.push({ name: '__none', stats: stats(none) });
    return { dc, stats: stats(inDc), sectors };
  }), [rows, dcs, data?.scope]);

  const listed = useMemo(() => {
    const q = fold(filter.search);
    return rows.filter(r =>
      (filter.etat === 'tous' || (filter.etat === 'en cours' ? naCategorie(r) === 'instance' : naCategorie(r) !== 'instance'))
      && (!filter.dc || dcOf(r) === filter.dc)
      && (!filter.secteur || (filter.secteur === '__none' ? !r.secteur : r.secteur === filter.secteur))
      && (!filter.stage || (naCategorie(r) === 'instance' && r.followUp.stage === filter.stage))
      && (!filter.bloque || naCategorie(r) === 'litige_orienteur')
      && (!filter.pending || !!r.pendingConnect)
      && (!filter.litige || (filter.litige === 'alerte' ? !!r.litigeState && LITIGE_ALERT_STATES.has(r.litigeState) : r.litigeState === filter.litige))
      && (!filter.reseau || (filter.reseau === 'IAM' ? r.reseau === 'IAM' : r.reseau !== 'IAM'))
      && (!q || fold(`${r.ref} ${r.adresse} ${r.motif} ${r.followUp.cablage?.name ?? ''} ${r.followUp.realisable?.name ?? ''} ${r.followUp.blocage?.label ?? ''}`).includes(q)),
    ).map(r => ({ r, h: ageHours(r, now) }))
      // Litiges needing an action first, then the oldest
      .sort((a, b) => Number(!!b.r.litigeState && LITIGE_ALERT_STATES.has(b.r.litigeState)) - Number(!!a.r.litigeState && LITIGE_ALERT_STATES.has(a.r.litigeState)) || (b.h ?? -1) - (a.h ?? -1));
  }, [rows, filter, now]);

  const pick = (f: Partial<Filter>) => {
    setFilter({ ...NO_FILTER, reseau: filter.reseau, ...f });
    setTimeout(() => document.getElementById('na-liste')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  };
  const current = open ? allRows.find(r => r.ref === open) ?? null : null;

  // The list as filtered on screen (same as the SAV dashboard's "Exporter")
  const filterLabel = [
    filter.etat === 'en cours' ? 'instance' : filter.etat === 'litige' ? 'litiges' : 'tous',
    reseau || filter.reseau,
    filter.secteur === '__none' ? 'non classés' : filter.secteur ?? (filter.dc ? DC_LABELS[filter.dc] : null),
    filter.stage && NA_STAGE_LABELS[filter.stage],
    filter.bloque && 'litiges orienteur',
    filter.pending && 'pas encore renseignés sur Connect',
    filter.litige && (filter.litige === 'alerte' ? 'litiges en alerte' : LITIGE_STATE_LABELS[filter.litige]),
    filter.search && `recherche ${filter.search}`,
  ].filter(Boolean).join(' · ');
  const exportList = () => {
    const out = listed.map(({ r, h }) => ({
      'Réf': r.ref,
      'DC': r.dc,
      'Secteur': r.secteur ?? 'Non classé',
      'Réseau': r.reseau,
      'Opérateur': r.operateur,
      'Reçu le (Connect)': r.dateReception,
      'Âge (jours)': h == null ? '' : Math.floor(h / 24),
      'Statut Connect': r.statut,
      'Étape Connect': r.etape,
      'En attente depuis (jours)': r.attenteJours ?? '',
      'En attente chez': r.attenteChez,
      'Suivi': r.etat === 'litige' ? LITIGE_STATE_LABELS[r.litigeState!] : NA_STAGE_LABELS[r.followUp.stage] + (r.recycled ? ' (recyclé)' : ''),
      'Motif litige': r.etat === 'litige' ? r.motif : '',
      'Catégorie': { instance: 'Instance', litige_connect: 'Litige Connect (chez IAM)', litige_orienteur: 'Litige orienteur (à renseigner sur Connect)' }[naCategorie(r)],
      'Pas encore sur Connect': r.pendingConnect === 'nf' ? 'NF à clôturer' : r.pendingConnect === 'blocage' ? 'Litige à renseigner' : '',
      'Point bloquant': r.followUp.blocage ? BLOCAGE_CATEGORIE_LABELS[r.followUp.blocage.categorie] : '',
      'Motif du blocage': r.followUp.blocage ? `${r.followUp.blocage.label}${r.followUp.blocage.comment ? ` — ${r.followUp.blocage.comment}` : ''}` : '',
      'Secteur modifié': r.secteurNote ?? '',
      'Action litige': r.followUp.litigeAction ? `${LITIGE_ACTION_LABELS[r.followUp.litigeAction.kind]}${r.followUp.litigeAction.comment ? ` : ${r.followUp.litigeAction.comment}` : ''}` : '',
      'Équipe câblage': r.followUp.cablage?.name ?? '',
      'Équipe réalisable': r.followUp.realisable?.name ?? '',
      'RDV': r.followUp.rdvDate ?? '',
      'Dernier commentaire': r.followUp.lastComment,
      'Dernière mise à jour': r.followUp.updatedAt ? `${new Date(r.followUp.updatedAt).toLocaleString('fr-FR')} · ${r.followUp.updatedBy}` : 'jamais',
      'SRO': r.sro,
      'PCO': r.pco,
      'Adresse': r.adresse,
    }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(out), 'Tickets NA');
    XLSX.writeFile(wb, `tickets-NA-${filterLabel.replace(/[^\p{L}\p{N}]+/gu, '_')}-${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  const runExport = async () => {
    if (!exportRange) return;
    try {
      const { sheet, count } = await naPost<{ sheet: (string | number)[][]; count: number }>({ action: 'EXPORT', ...exportRange });
      if (!count) { setError('Aucun NF saisi sur cette période.'); return; }
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(sheet), 'AVANCEMENT GLOBAL');
      XLSX.writeFile(wb, `avancement-NA-${exportRange.from}-au-${exportRange.to}.xlsx`);
      setExportRange(null);
    } catch (e: any) {
      setError(e?.message || 'Export impossible.');
    }
  };

  if (loading && !data) return <div className="p-10 text-center text-sm text-slate-500">Chargement du suivi NA…</div>;

  return (
    <div className="space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="text-xs text-slate-500">
          {data?.import ? <>Import Connect NA <b className="text-slate-800">{data.import.filename}</b> · importé le {new Date(data.import.importedAt).toLocaleString('fr-FR')} · clos et annulés masqués</> : 'Aucun export Connect chargé.'}
          {data?.scope && <span className="ml-1">· Vos secteurs : <b className="text-slate-800">{data.scope.join(', ') || 'aucun'}</b></span>}
        </div>
        <div className="flex items-center gap-2">
          <div className="flex gap-1 p-1 bg-white rounded-xl border border-slate-200">
            {([['dashboard', 'Tableau de bord'], ['eligibility', 'Éligibilité'], ...(data?.isManager ? [['import', 'Import Connect NA']] as const : [])] as const).map(([id, label]) => (
              <button key={id} onClick={() => setPage(id)} className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap ${page === id ? 'bg-brand-navy-900 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>{label}</button>
            ))}
          </div>
          <button onClick={() => { const d = new Date().toISOString().slice(0, 10); setExportRange({ from: `${d.slice(0, 8)}01`, to: d }); }}
            className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold flex items-center gap-1.5"><Download className="w-4 h-4" /> Export NF (réception)</button>
          <button onClick={() => void load()} className="p-2 rounded-xl border border-slate-200 bg-white text-slate-500 hover:text-slate-900" title="Actualiser">
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {page === 'eligibility' && <EligibilityPanel isManager={!!data?.isManager} />}
      {page === 'import' && data?.isManager && <ConnectImportPanel activite="NA" current={data.import} onImported={() => { void load(); setPage('dashboard'); }} />}
      {page === 'dashboard' && <>
      {error && (
        <div className="flex items-start gap-2 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl px-3 py-2 text-xs">
          <AlertTriangle className="w-4 h-4 shrink-0" /><span className="flex-1">{error}</span>
          <button onClick={() => setError(null)} aria-label="Fermer"><X className="w-4 h-4" /></button>
        </div>
      )}

      {exportRange && (
        <div className="flex flex-wrap items-center gap-2 bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs">
          <b>NF saisis du</b>
          <input type="date" value={exportRange.from} onChange={e => setExportRange({ ...exportRange, from: e.target.value })} className="border border-slate-300 rounded-lg px-2 py-1" />
          <b>au</b>
          <input type="date" value={exportRange.to} onChange={e => setExportRange({ ...exportRange, to: e.target.value })} className="border border-slate-300 rounded-lg px-2 py-1" />
          <button onClick={() => void runExport()} className="px-3 py-1.5 rounded-lg bg-brand-navy-900 text-white font-bold">Télécharger (format AVANCEMENT GLOBAL)</button>
          <button onClick={() => setExportRange(null)} className="px-2 py-1.5 text-slate-500">Annuler</button>
        </div>
      )}

      {/* Pressure on the litiges */}
      {total.alertes > 0 && (
        <button onClick={() => pick({ etat: 'litige', litige: 'alerte' })}
          className="w-full text-left flex flex-wrap items-center gap-x-4 gap-y-1 bg-rose-600 text-white rounded-2xl px-4 py-3 hover:bg-rose-700">
          <AlertTriangle className="w-5 h-5" />
          <b className="text-base">{fmt(total.alertes)} litige(s) NA à traiter</b>
          <span className="text-sm">{fmt(total.byLitige.sans_action)} sans action · {fmt(total.byLitige.iam_sans_reponse)} IAM sans réponse (relancer) · {fmt(total.byLitige.traitement_retard)} traitement en retard</span>
          <span className="ml-auto text-xs underline">Voir la liste</span>
        </button>
      )}

      {/* Typed in the app before the latest export, still not reported in Connect */}
      {total.nonRenseignes > 0 && (
        <button onClick={() => pick({ pending: true })}
          className="w-full text-left flex flex-wrap items-center gap-x-4 gap-y-1 bg-amber-500 text-white rounded-2xl px-4 py-3 hover:bg-amber-600">
          <AlertTriangle className="w-5 h-5" />
          <b className="text-base">{fmt(total.nonRenseignes)} ticket(s) pas encore mis à jour sur Connect</b>
          <span className="text-sm">litige ou NF saisi ici avant le dernier export, mais toujours chez nous dans Connect</span>
          <span className="ml-auto text-xs underline">Voir la liste</span>
        </button>
      )}

      {/* Network: filters the whole dashboard */}
      <div className="flex flex-wrap items-center gap-3 text-xs">
        <span className="font-bold text-slate-600">Réseau</span>
        <Seg value={reseau} onChange={setReseau} options={[['', 'IAM + dégroupage'], ['IAM', 'IAM'], ['Dégroupage', 'Dégroupage (Inwi, Orange)']]} />
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
        <Kpi label="NA en instance (chez nous)" value={total.instance} caption={split(total.instance, total.instanceIam)} onClick={() => pick({ etat: 'en cours' })} />
        <Kpi label="Non affectés" value={total.byStage.non_affecte} caption="aucune équipe" tone="text-rose-600" onClick={() => pick({ etat: 'en cours', stage: 'non_affecte' })} />
        <Kpi label="En cours terrain" value={total.byStage.affecte + total.byStage.rdv + total.byStage.tirage + total.byStage.raccordement}
          caption={`${fmt(total.byStage.rdv)} RDV · ${fmt(total.byStage.tirage)} tirage · ${fmt(total.byStage.raccordement)} raccordement`} tone="text-sky-700" onClick={() => pick({ etat: 'en cours' })} />
        <Kpi label="Litiges orienteur" value={total.bloques} caption="bloqués aujourd’hui : à renseigner sur Connect" tone="text-amber-600" onClick={() => pick({ etat: 'litige', bloque: true })} />
        <Kpi label="NF saisis" value={total.byStage.nf} caption="à clôturer sur Connect" tone="text-emerald-700" onClick={() => pick({ etat: 'en cours', stage: 'nf' })} />
        <Kpi label="Litiges Connect (chez IAM)" value={total.litiges} caption={split(total.litiges, total.litigesIam)} tone="text-rose-600"
          highlight={total.alertes > 0} onClick={() => pick({ etat: 'litige' })} />
      </div>

      {/* IAM vs unbundling, whatever the filter */}
      <NetworkCompare rows={allRows} onPick={(r, f) => { setReseau(r); pick(f); }} />

      {/* Matrix */}
      <section className="bg-white rounded-2xl border border-slate-200/80 overflow-x-auto">
        <table className="w-full text-sm min-w-[1080px]">
          <thead>
            <tr className="text-[10px] uppercase tracking-wider text-slate-400">
              <th className="text-left font-bold px-3 pt-2" />
              <th colSpan={7} className="font-bold pt-2 text-sky-700 border-b border-slate-100">Instance Connect — avancement saisi</th>
              <th colSpan={4} className="font-bold pt-2 text-rose-600 border-b border-slate-100">Litiges Connect (chez IAM) — action de l’orienteur</th>
              <th className="font-bold pt-2 text-amber-600 border-b border-slate-100">Litiges orienteur</th>
              <th />
            </tr>
            <tr className="text-[10px] uppercase tracking-wider text-slate-400 border-b border-slate-100">
              <th className="text-left font-bold px-3 py-2">DC / secteur</th>
              <th className="text-right font-bold px-2">Total</th>
              {NA_STAGES.map(s => <th key={s} className="text-right font-bold px-2">{NA_STAGE_LABELS[s]}</th>)}
              <th className="text-right font-bold px-2">Total</th>
              <th className="text-right font-bold px-2 text-rose-600">Sans action</th>
              <th className="text-right font-bold px-2 text-rose-600">IAM sans rép.</th>
              <th className="text-right font-bold px-2 text-rose-600">En retard</th>
              <th className="text-right font-bold px-2 text-amber-600">À renseigner sur Connect</th>
              <th className="text-left font-bold px-3">Orienteurs</th>
            </tr>
          </thead>
          <tbody>
            {groups.map(g => {
              const isOpen = !collapsed.has(g.dc);
              return (
                <React.Fragment key={g.dc}>
                  <MatrixRow strong stats={g.stats} onPick={f => pick({ dc: g.dc, ...f })}
                    label={<button onClick={() => setCollapsed(c => { const n = new Set(c); if (n.has(g.dc)) n.delete(g.dc); else n.add(g.dc); return n; })} className="flex items-center gap-1 font-bold text-slate-900">
                      {isOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}{DC_LABELS[g.dc] ?? g.dc}</button>} />
                  {isOpen && g.sectors.map(s => (
                    <MatrixRow key={s.name} stats={s.stats} onPick={f => pick({ dc: g.dc, secteur: s.name, ...f })}
                      contacts={s.name === '__none' ? undefined : data?.sectorContacts[s.name] ?? []}
                      label={<span className="flex items-center gap-2 pl-6 text-slate-700"><span className="w-2 h-2 rounded-full" style={{ background: s.name === '__none' ? '#94a3b8' : sectorColor(s.name) }} />{s.name === '__none' ? 'Non classés' : s.name}</span>} />
                  ))}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </section>

      {/* Teams and orienteurs */}
      <TeamsActivity teams={data?.activity.teams ?? []} />
      {readOnly && <OrienteursActivity orienteurs={data?.activity.orienteurs ?? []} />}

      {/* List */}
      <section id="na-liste" className="bg-white rounded-2xl border border-slate-200/80 scroll-mt-4">
        <div className="flex flex-wrap items-center gap-2 px-4 py-3 border-b border-slate-100 text-xs">
          <h3 className="text-sm font-bold text-slate-900 mr-2">Tickets NA — {fmt(listed.length)}</h3>
          <Seg value={filter.etat} onChange={v => setFilter(f => ({ ...f, etat: v, stage: v === 'litige' ? null : f.stage, litige: v === 'en cours' ? null : f.litige }))}
            options={[['tous', 'Tous'], ['en cours', 'Instance'], ['litige', 'Litiges']]} />
          {(filter.dc || filter.secteur || filter.stage || filter.litige || filter.bloque || filter.pending) && (
            <button onClick={() => setFilter(f => ({ ...NO_FILTER, etat: f.etat, reseau: f.reseau, search: f.search }))} className="flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 font-semibold">
              {[filter.secteur === '__none' ? 'Non classés' : filter.secteur ?? (filter.dc ? DC_LABELS[filter.dc] : null), filter.stage && NA_STAGE_LABELS[filter.stage], filter.bloque && 'Litiges orienteur', filter.pending && 'Pas encore sur Connect', filter.litige && (filter.litige === 'alerte' ? 'Litiges en alerte' : LITIGE_STATE_LABELS[filter.litige])].filter(Boolean).join(' · ')}
              <X className="w-3 h-3" />
            </button>
          )}
          <label className="ml-auto flex items-center gap-1.5 border border-slate-200 rounded-lg px-2 py-1.5 min-w-60">
            <Search className="w-3.5 h-3.5 text-slate-400" />
            <input value={filter.search} onChange={e => setFilter(f => ({ ...f, search: e.target.value }))} placeholder="Réf, adresse, équipe, motif…" className="flex-1 outline-none" />
          </label>
          {listed.length > 0 && (
            <button onClick={exportList} title={`Exporter les ${fmt(listed.length)} tickets de la liste (${filterLabel}) en Excel`}
              className="px-3 py-1.5 rounded-lg border border-slate-200 font-semibold flex items-center gap-1.5 hover:bg-slate-50">
              <Download className="w-3.5 h-3.5" /> Exporter
            </button>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs min-w-[1000px]">
            <thead>
              <tr className="text-[10px] uppercase tracking-wider text-slate-400 text-left">
                <th className="font-bold px-4 py-2">Réf</th>
                <th className="font-bold px-2">Secteur</th>
                <th className="font-bold px-2">Réseau</th>
                <th className="font-bold px-2 text-right">Âge</th>
                <th className="font-bold px-2">En attente depuis</th>
                <th className="font-bold px-2">Statut Connect</th>
                <th className="font-bold px-2">Suivi</th>
                <th className="font-bold px-2">Équipes</th>
                <th className="font-bold px-2">Dernière mise à jour</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {listed.slice(0, limit).map(({ r, h }) => (
                <tr key={r.ref} className="border-t border-slate-50 hover:bg-slate-50/60 cursor-pointer" onClick={() => setOpen(r.ref)}>
                  <td className="px-4 py-1.5 font-mono font-semibold text-slate-900">{r.ref}</td>
                  <td className="px-2">{r.secteur ?? <span className="text-amber-700">Non classé</span>}</td>
                  <td className="px-2">{r.reseau}</td>
                  <td className="px-2 text-right tabular-nums">{fmtAge(h)}</td>
                  <td className={`px-2 tabular-nums whitespace-nowrap ${(r.attenteJours ?? 0) >= 3 ? 'text-rose-600 font-bold' : 'text-slate-700'}`}>{attenteText(r)}</td>
                  <td className="px-2 text-slate-600">{r.statut}</td>
                  <td className="px-2">
                    {r.etat === 'litige'
                      ? <span className="flex flex-col gap-0.5"><span className={`self-start px-2 py-0.5 rounded-full font-bold ${LITIGE_CHIP[r.litigeState!]}`}>{LITIGE_STATE_LABELS[r.litigeState!]}</span><span className="text-slate-500">{r.motif}</span></span>
                      : <span className="flex flex-col gap-0.5"><span className="flex items-center gap-1"><span className={`px-2 py-0.5 rounded-full font-semibold ${STAGE_CHIP[r.followUp.stage]}`}>{NA_STAGE_LABELS[r.followUp.stage]}</span>{r.recycled && <span className="text-emerald-700 font-semibold">recyclé</span>}</span>
                          {r.followUp.blocage && <span className="self-start px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 font-semibold">Litige orienteur : {r.followUp.blocage.label}</span>}</span>}
                    {r.pendingConnect && <span className="block mt-0.5 text-[11px] font-bold text-rose-600">{r.pendingConnect === 'nf' ? 'NF pas encore clôturé sur Connect' : 'Pas encore renseigné sur Connect'}</span>}
                  </td>
                  <td className="px-2 text-slate-700">{[r.followUp.cablage && `Câbl. ${r.followUp.cablage.name}`, r.followUp.realisable && `Réal. ${r.followUp.realisable.name}`].filter(Boolean).join(' · ') || '—'}</td>
                  <td className="px-2 text-slate-500">{r.followUp.updatedAt ? `${new Date(r.followUp.updatedAt).toLocaleDateString('fr-FR')} · ${r.followUp.updatedBy}` : 'jamais'}</td>
                  <td className="px-2 text-right"><span className="px-2.5 py-1 rounded-lg bg-brand-navy-900 text-white font-bold">{rowReadOnly(r) ? 'Voir' : 'Suivre'}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
          {!listed.length && <p className="px-4 py-6 text-sm text-slate-500">Aucun ticket.</p>}
          {listed.length > limit && (
            <button onClick={() => setLimit(l => l + 200)} className="w-full py-2.5 text-xs font-bold text-brand-navy-700 hover:bg-slate-50 border-t border-slate-100">
              Afficher plus ({fmt(limit)} affichés sur {fmt(listed.length)})
            </button>
          )}
        </div>
      </section>

      {current && data && (
        <NaTicketDrawer row={current} technicians={data.technicians} readOnly={rowReadOnly(current)} onClose={() => setOpen(null)}
          onSaved={async () => { await load(); }} />
      )}
      </>}
    </div>
  );
};

function Seg<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: [T, string][] }) {
  return (
    <div className="flex gap-1 p-1 bg-slate-100 rounded-xl">
      {options.map(([v, l]) => <button key={v} onClick={() => onChange(v)} className={`px-3 py-1 rounded-lg font-bold ${value === v ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'}`}>{l}</button>)}
    </div>
  );
}

const Kpi: React.FC<{ label: string; value: number; caption: string; tone?: string; highlight?: boolean; onClick: () => void }> = ({ label, value, caption, tone = 'text-slate-900', highlight, onClick }) => (
  <button onClick={onClick} className={`text-left bg-white rounded-2xl border p-4 hover:border-slate-400 ${highlight ? 'border-rose-300 ring-2 ring-rose-100' : 'border-slate-200/80'}`}>
    <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">{label}</div>
    <div className={`text-3xl font-bold tabular-nums mt-1 ${tone}`}>{fmt(value)}</div>
    <div className="text-[11px] text-slate-500 mt-1">{caption}</div>
  </button>
);

const MatrixRow: React.FC<{ label: React.ReactNode; stats: Stats; strong?: boolean; contacts?: string[]; onPick: (f: Partial<Filter>) => void }> = ({ label, stats: s, strong, contacts, onPick }) => {
  const cell = (n: number, f: Partial<Filter>, cls: string) => (
    <td className="px-1 text-right">
      <button disabled={!n} onClick={() => onPick(f)} className={`w-full text-right px-1.5 py-1 rounded-md tabular-nums hover:bg-slate-100 ${n ? cls : 'text-slate-300'} ${strong ? 'font-bold' : 'font-semibold'}`}>{fmt(n)}</button>
    </td>
  );
  // Total with its IAM / unbundling split
  const total = (n: number, iam: number, f: Partial<Filter>) => (
    <td className="px-1 text-right">
      <button disabled={!n} onClick={() => onPick(f)} className={`w-full text-right px-1.5 py-1 rounded-md hover:bg-slate-100 ${n ? 'text-slate-900' : 'text-slate-300'}`}>
        <span className={`block tabular-nums ${strong ? 'font-bold' : 'font-semibold'}`}>{fmt(n)}</span>
        {n > 0 && <span className="block text-[10px] font-normal text-slate-500 whitespace-nowrap">IAM {fmt(iam)} · Dég. {fmt(n - iam)}</span>}
      </button>
    </td>
  );
  return (
    <tr className={strong ? 'border-t border-slate-200 bg-slate-50/60' : 'border-t border-slate-50'}>
      <td className="px-3 py-1.5">{label}</td>
      {total(s.instance, s.instanceIam, { etat: 'en cours' })}
      {NA_STAGES.map(st => <React.Fragment key={st}>{cell(s.byStage[st], { etat: 'en cours', stage: st }, st === 'non_affecte' ? 'text-rose-600' : st === 'nf' ? 'text-emerald-700' : 'text-sky-700')}</React.Fragment>)}
      {total(s.litiges, s.litigesIam, { etat: 'litige' })}
      {cell(s.byLitige.sans_action, { etat: 'litige', litige: 'sans_action' }, 'text-rose-600')}
      {cell(s.byLitige.iam_sans_reponse, { etat: 'litige', litige: 'iam_sans_reponse' }, 'text-rose-600')}
      {cell(s.byLitige.traitement_retard, { etat: 'litige', litige: 'traitement_retard' }, 'text-rose-600')}
      {cell(s.bloques, { etat: 'litige', bloque: true }, 'text-amber-600')}
      <td className="px-3 text-[11px] text-slate-500">
        {contacts && (contacts.length ? <span className="flex items-center gap-1"><Phone className="w-3 h-3" />{contacts.join(', ')}</span> : <span className="text-amber-700">Aucun orienteur</span>)}
      </td>
    </tr>
  );
};
