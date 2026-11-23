import React, { useCallback, useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import type { Ticket, User } from '../../types';
import { store } from '../../services/storage';
import { connectCancelCorrection, connectCorrection, connectDashboard, connectExportRows } from '../../services/api';
import { DC_LABELS, DC_SECTORS, fold } from '../../domain/connect/sectorRules';
import { HORS_ZONE, type Etat } from '../../domain/connect/connectTickets';
import { sectorColor } from '../../domain/connect/colors';
import type { ConnectDashboard, ConnectRow, CorrectionRow } from '../../domain/connect/payload';
import { GroupCards, type Group } from './GroupCards';
import { SectorMap } from './SectorMap';
import { ConnectTicketList } from './ConnectTicketList';
import { ReassignDialog, type ReassignRequest } from './ReassignDialog';
import { ReconciliationPanel } from './ReconciliationPanel';
import { ConnectImportPanel } from './ConnectImportPanel';
import { CorrectionsPanel } from './CorrectionsPanel';
import { AlertTriangle, CheckCircle2, ChevronRight, Download, RefreshCw, Search, X } from 'lucide-react';

type Tab = 'dashboard' | 'gaps' | 'corrections' | 'import';
type Activite = 'toutes' | 'Production' | 'SAV';
type EtatFiltre = 'tous' | Etat | 'hors zone';

const fmt = (n: number) => n.toLocaleString('fr-FR');
const ETATS: { key: EtatFiltre; label: string }[] = [
  { key: 'en cours', label: 'En cours' },
  { key: 'litige', label: 'Litige' },
  { key: 'clos', label: 'Clos' },
  { key: 'tous', label: 'Tous' },
  { key: 'hors zone', label: 'Hors zone' },
];
const fmtPeriod = (iso?: string | null) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '—');

/**
 * "Suivi Connect": tickets of the official Connect export by true sector (DC → sector → quartier),
 * reconciliation with the dispatch, corrections shared by every user. Default view: SAV · En cours.
 */
export const ConnectView: React.FC<{ currentUser: User; onOpenTicketHistory: (t: Ticket) => void }> = ({ currentUser, onOpenTicketHistory }) => {
  const [data, setData] = useState<ConnectDashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('dashboard');

  const [activite, setActivite] = useState<Activite>('SAV');
  const [etat, setEtat] = useState<EtatFiltre>('en cours');
  const [statut, setStatut] = useState('');
  const [attente, setAttente] = useState('');
  const [ecartOnly, setEcartOnly] = useState(false);
  const [search, setSearch] = useState('');
  const [dc, setDc] = useState<string | null>(null);
  const [secteur, setSecteur] = useState<string | null>(null);
  const [quartier, setQuartier] = useState<string | null>(null);
  const [reassign, setReassign] = useState<ReassignRequest | null>(null);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await connectDashboard());
    } catch (e: any) {
      setError(e?.message || 'Chargement impossible.');
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const tickets = data?.tickets ?? [];
  const statuts = useMemo(() => [...new Set(tickets.map(t => t.statut))].sort(), [tickets]);
  const matchesSearch = useCallback((t: ConnectRow) => {
    const q = fold(search);
    return !q || fold(`${t.ref} ${t.adresse} ${t.technicien} ${t.etape}`).includes(q);
  }, [search]);

  // Cross filters. Hors zone tickets are removed from everything, except in the "Hors zone" filter.
  const filtered = useMemo(() => tickets.filter(t =>
    (etat === 'hors zone' ? t.horsZone : !t.horsZone && (etat === 'tous' || t.etat === etat))
    && (activite === 'toutes' || t.activite === activite)
    && (!statut || t.statut === statut)
    && (!attente || t.attenteChez === attente)
    && (!ecartOnly || t.ecart)
    && matchesSearch(t)), [tickets, etat, activite, statut, attente, ecartOnly, matchesSearch]);

  const etatCounts = useMemo(() => {
    const base = tickets.filter(t => (activite === 'toutes' || t.activite === activite) && (!attente || t.attenteChez === attente) && matchesSearch(t));
    const inZone = base.filter(t => !t.horsZone);
    return {
      'en cours': inZone.filter(t => t.etat === 'en cours').length,
      litige: inZone.filter(t => t.etat === 'litige').length,
      clos: inZone.filter(t => t.etat === 'clos').length,
      tous: inZone.length,
      'hors zone': base.length - inZone.length,
    } as Record<EtatFiltre, number>;
  }, [tickets, activite, attente, matchesSearch]);

  const dcGroups: Group[] = useMemo(() => {
    const known = Object.keys(DC_SECTORS);
    const visibleDcs = data?.scope ? known.filter(d => DC_SECTORS[d].some(s => data.scope!.includes(s))) : known;
    const others = [...new Set(filtered.map(t => fold(t.dc)))].filter(d => !known.includes(d));
    return [...visibleDcs, ...others].map(d => ({
      key: d,
      label: DC_LABELS[d] ?? (d || '(DC vide)'),
      note: `${DC_SECTORS[d]?.length ?? 0} secteurs`,
      tickets: filtered.filter(t => fold(t.dc) === d),
    })).filter(g => g.tickets.length || known.includes(g.key));
  }, [filtered, data?.scope]);

  const inDc = useMemo(() => (dc ? filtered.filter(t => fold(t.dc) === dc) : filtered), [filtered, dc]);
  const sectorGroups: Group[] = useMemo(() => {
    if (!dc) return [];
    const names = (DC_SECTORS[dc] ?? []).filter(s => !data?.scope || data.scope.includes(s));
    const groups: Group[] = names.map(s => {
      const ts = inDc.filter(t => t.secteur === s);
      const doubt = ts.filter(t => t.confiance === 'à vérifier').length;
      return { key: s, label: s, color: sectorColor(s), tickets: ts, note: doubt ? `dont ${fmt(doubt)} à vérifier` : undefined, contacts: data?.sectorContacts[s] ?? [] };
    });
    const none = inDc.filter(t => !t.secteur);
    if (none.length) groups.push({ key: '__none', label: 'Non classés', note: 'À réaffecter', tickets: none });
    return groups;
  }, [dc, inDc, data]);

  const scope = useMemo(() => (secteur ? inDc.filter(t => (secteur === '__none' ? !t.secteur : t.secteur === secteur)) : inDc), [inDc, secteur]);
  const listed = useMemo(() => (quartier ? scope.filter(t => t.loc?.quartier === quartier) : scope), [scope, quartier]);
  const sortedList = useMemo(() => [...listed].sort((a, b) => (b.attenteJours ?? -1) - (a.attenteJours ?? -1)), [listed]);

  const confStats = useMemo(() => {
    const m: Record<string, number> = {};
    for (const t of tickets) if (!t.horsZone) m[t.confiance] = (m[t.confiance] ?? 0) + 1;
    return m;
  }, [tickets]);
  const ecarts = tickets.filter(t => t.ecart && !t.horsZone).length;
  const absentCount = data?.gaps.filter(g => g.kinds.includes('ABSENT_DISPATCH')).length ?? 0;

  const openReassignTicket = (t: ConnectRow) => setReassign({ ticket: t, zoneTickets: t.zone ? tickets.filter(x => x.zone === t.zone) : [t] });
  const openReassignZone = (ts: ConnectRow[]) => {
    const zone = ts[0]?.zone;
    setReassign({ ticket: null, zoneTickets: zone ? tickets.filter(x => x.zone === zone) : ts });
  };

  const saveReassign = async (scopeKind: 'ticket' | 'quartier', cible: string, note: string) => {
    if (!reassign) return;
    const s = reassign.ticket ?? reassign.zoneTickets[0];
    setSaving(true);
    try {
      await connectCorrection(scopeKind, scopeKind === 'ticket' ? s.ref : s.zone!, cible, note);
      const what = cible === HORS_ZONE ? 'mis hors zone' : `réaffecté à ${cible}`;
      setNotice(scopeKind === 'ticket' ? `Ticket ${s.ref} ${what}.` : `Quartier « ${s.quartier} » ${what} (${reassign.zoneTickets.length} tickets).`);
      setReassign(null);
      await load();
    } catch (e: any) {
      setError(e?.message || 'Enregistrement impossible.');
    } finally {
      setSaving(false);
    }
  };
  const removeReassign = async (scopeKind: 'ticket' | 'quartier') => {
    if (!reassign) return;
    const s = reassign.ticket ?? reassign.zoneTickets[0];
    await cancelCorrection({ scope: scopeKind, key: scopeKind === 'ticket' ? s.ref : s.zone! } as CorrectionRow);
    setReassign(null);
  };
  const cancelCorrection = async (c: Pick<CorrectionRow, 'scope' | 'key'>) => {
    setSaving(true);
    try {
      await connectCancelCorrection(c.scope, c.key);
      setNotice('Correction annulée.');
      await load();
    } catch (e: any) {
      setError(e?.message || 'Annulation impossible.');
    } finally {
      setSaving(false);
    }
  };

  const scopeLabel = [dc ? DC_LABELS[dc] ?? dc : 'Toutes les DC', secteur ? (secteur === '__none' ? 'Non classés' : secteur) : null, quartier].filter(Boolean).join(' › ');

  const exportSelection = async () => {
    setExporting(true);
    try {
      const { rows } = await connectExportRows(sortedList.map(t => t.ref));
      const raw = new Map(rows.map(r => [String(r['Réf commande']), r]));
      const out = sortedList.map(t => ({
        'Vrai secteur': t.horsZone ? 'Hors zone' : t.secteur ?? '(non classé)',
        'Activité': t.activite,
        'État': t.etat,
        'Confiance secteur': t.confiance,
        'Méthode': t.methode,
        'Écart avec Connect': t.ecart ? 'Oui' : '',
        ...(raw.get(t.ref) ?? {}),
      }));
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(out), 'Tickets');
      XLSX.writeFile(wb, `connect-${scopeLabel.replace(/[^\w]+/g, '_')}-${new Date().toISOString().slice(0, 10)}.xlsx`);
    } catch (e: any) {
      setError(e?.message || 'Export impossible.');
    } finally {
      setExporting(false);
    }
  };

  const openDispatchTicket = (id: string) => {
    const t = store.getTicketById(id);
    if (t) onOpenTicketHistory(t);
  };

  const tabs: [Tab, string, number | null][] = [
    ['dashboard', 'Tableau de bord', null],
    ['gaps', 'Rapprochement', absentCount],
    ['corrections', 'Corrections', data?.corrections.length ?? 0],
    ...(data?.canImport ? [['import', 'Import Connect', null] as [Tab, string, null]] : []),
  ];

  if (loading && !data) return <div className="p-10 text-center text-sm text-slate-500">Chargement du suivi Connect…</div>;

  return (
    <div className="space-y-4">
      {/* Export in use + tabs */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="text-xs text-slate-500">
          {data?.import ? (
            <>Export Connect : <b className="text-slate-800">{data.import.filename}</b> · reçus du {fmtPeriod(data.import.periodFrom)} au {fmtPeriod(data.import.periodTo)} · importé le {new Date(data.import.importedAt).toLocaleString('fr-FR')}</>
          ) : 'Aucun export Connect chargé.'}
          {data?.scope && <span className="ml-1">· Vos secteurs : <b className="text-slate-800">{data.scope.join(', ') || 'aucun'}</b></span>}
        </div>
        <div className="flex items-center gap-2">
          <div className="flex gap-1 p-1 bg-white rounded-xl border border-slate-200 overflow-x-auto">
            {tabs.map(([id, label, count]) => (
              <button key={id} onClick={() => setTab(id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap ${tab === id ? 'bg-brand-navy-900 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>
                {label}{count != null && <span className={`ml-1.5 ${tab === id ? 'text-white/70' : id === 'gaps' && count ? 'text-rose-600' : 'text-slate-400'}`}>{fmt(count)}</span>}
              </button>
            ))}
          </div>
          <button onClick={() => void load()} className="p-2 rounded-xl border border-slate-200 bg-white text-slate-500 hover:text-slate-900" title="Actualiser">
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {error && (
        <div className="flex items-start gap-2 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl px-3 py-2 text-xs">
          <AlertTriangle className="w-4 h-4 shrink-0" /><span className="flex-1">{error}</span>
          <button onClick={() => setError(null)} aria-label="Fermer"><X className="w-4 h-4" /></button>
        </div>
      )}
      {notice && (
        <div className="flex items-start gap-2 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl px-3 py-2 text-xs">
          <CheckCircle2 className="w-4 h-4 shrink-0" /><span className="flex-1">{notice}</span>
          <button onClick={() => setNotice(null)} aria-label="Fermer"><X className="w-4 h-4" /></button>
        </div>
      )}

      {tab === 'import' && data?.canImport && <ConnectImportPanel current={data.import} onImported={() => { void load(); setTab('dashboard'); }} />}
      {tab === 'corrections' && <CorrectionsPanel corrections={data?.corrections ?? []} onCancel={cancelCorrection} />}
      {tab === 'gaps' && data && <ReconciliationPanel gaps={data.gaps} sectorContacts={data.sectorContacts} onOpenDispatchTicket={openDispatchTicket} />}

      {tab === 'dashboard' && !data?.import && (
        <div className="bg-white rounded-2xl border border-slate-200/80 p-10 text-center text-sm text-slate-500">
          Aucun export Connect chargé.{data?.canImport ? ' Chargez-le dans l’onglet « Import Connect ».' : ' Le manager doit charger l’export Connect.'}
        </div>
      )}

      {tab === 'dashboard' && data?.import && (
        <>
          <p className="text-xs text-slate-500">
            {fmt(tickets.length)} tickets · corrigé {fmt(confStats['corrigé'] ?? 0)} · validé {fmt(confStats['validé'] ?? 0)} · sûr {fmt(confStats['sûr'] ?? 0)} · probable {fmt(confStats['probable'] ?? 0)} ·{' '}
            <span className={confStats['à vérifier'] ? 'text-amber-700 font-semibold' : ''}>à vérifier {fmt(confStats['à vérifier'] ?? 0)}</span> · non classé {fmt((confStats['non classé'] ?? 0) + (confStats['hors périmètre'] ?? 0))} ·
            hors zone {fmt(etatCounts['hors zone'])} · <span className="text-rose-600 font-semibold">{fmt(ecarts)} secteurs Connect faux</span>
          </p>

          {/* Filters */}
          <div className="bg-white rounded-2xl border border-slate-200/80 p-3 flex flex-wrap items-center gap-2 text-xs">
            <div className="flex gap-1 p-1 bg-slate-100 rounded-xl">
              {(['SAV', 'Production', 'toutes'] as const).map(a => (
                <button key={a} onClick={() => setActivite(a)} className={`px-3 py-1.5 rounded-lg font-bold ${activite === a ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'}`}>
                  {a === 'toutes' ? 'Toutes activités' : a}
                </button>
              ))}
            </div>
            <div className="flex gap-1 p-1 bg-slate-100 rounded-xl overflow-x-auto">
              {ETATS.map(e => (
                <button key={e.key} onClick={() => setEtat(e.key)}
                  className={`px-3 py-1.5 rounded-lg font-bold whitespace-nowrap ${etat === e.key ? (e.key === 'litige' ? 'bg-rose-600 text-white' : 'bg-white text-slate-900 shadow-xs') : e.key === 'litige' ? 'text-rose-700' : 'text-slate-600'}`}>
                  {e.label} <span className="opacity-60 tabular-nums">{fmt(etatCounts[e.key])}</span>
                </button>
              ))}
            </div>
            <select value={statut} onChange={e => setStatut(e.target.value)} className="border border-slate-200 rounded-xl px-2.5 py-2 bg-white" aria-label="Statut">
              <option value="">Tous les statuts</option>
              {statuts.map(s => <option key={s} value={s}>{s}</option>)}
            </select>
            <select value={attente} onChange={e => setAttente(e.target.value)} className="border border-slate-200 rounded-xl px-2.5 py-2 bg-white" aria-label="En attente chez">
              <option value="">En attente chez : tous</option>
              <option value="Partenaire">Partenaire</option>
              <option value="Interne">Interne</option>
            </select>
            <label className="flex items-center gap-1.5 font-semibold text-slate-700 cursor-pointer">
              <input type="checkbox" checked={ecartOnly} onChange={e => setEcartOnly(e.target.checked)} /> Secteur Connect faux
            </label>
            <div className="relative flex-1 min-w-48">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Réf, adresse, technicien, étape…"
                className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-9 pr-3 py-2" />
            </div>
          </div>

          {/* Breadcrumb */}
          <nav className="flex flex-wrap items-center gap-1 text-sm" aria-label="Niveau">
            <button onClick={() => { setDc(null); setSecteur(null); setQuartier(null); }} className={!dc ? 'font-bold text-slate-900' : 'text-brand-navy-700 hover:underline'}>Toutes les DC</button>
            {dc && <><ChevronRight className="w-4 h-4 text-slate-400" /><button onClick={() => { setSecteur(null); setQuartier(null); }} className={!secteur ? 'font-bold text-slate-900' : 'text-brand-navy-700 hover:underline'}>{DC_LABELS[dc] ?? dc}</button></>}
            {secteur && <><ChevronRight className="w-4 h-4 text-slate-400" /><button onClick={() => setQuartier(null)} className={!quartier ? 'font-bold text-slate-900' : 'text-brand-navy-700 hover:underline'}>{secteur === '__none' ? 'Non classés' : secteur}</button></>}
            {quartier && <><ChevronRight className="w-4 h-4 text-slate-400" /><span className="font-bold text-slate-900">{quartier}</span></>}
          </nav>

          {!dc
            ? <GroupCards groups={dcGroups} selected={null} onSelect={k => { setDc(k); setSecteur(null); setQuartier(null); }} hint="Voir les secteurs de cette DC" />
            : <GroupCards groups={sectorGroups} selected={secteur} onSelect={k => { setSecteur(secteur === k ? null : k); setQuartier(null); }} hint="Filtrer la carte et la liste sur ce secteur" />}

          <div className="grid xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] gap-4 items-start">
            <SectorMap tickets={scope} fitKey={`${dc}|${secteur}`} onPickQuartier={setQuartier} onReassignZone={openReassignZone} />
            <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 border-b border-slate-100">
                <h3 className="text-sm font-bold text-slate-900">{scopeLabel} · {fmt(listed.length)} tickets</h3>
                <div className="flex items-center gap-2">
                  {quartier && <button onClick={() => setQuartier(null)} className="text-xs font-semibold text-brand-navy-700 hover:underline">retirer le filtre quartier</button>}
                  <button onClick={() => void exportSelection()} disabled={exporting || !listed.length}
                    className="px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-1.5 disabled:opacity-40">
                    <Download className="w-3.5 h-3.5" /> {exporting ? 'Export…' : `Exporter (${fmt(listed.length)})`}
                  </button>
                </div>
              </div>
              <ConnectTicketList key={`${dc}|${secteur}|${quartier}|${etat}`} tickets={sortedList} onReassign={openReassignTicket} />
            </div>
          </div>
        </>
      )}

      {reassign && (
        <ReassignDialog request={reassign} corrections={data?.corrections ?? []} busy={saving}
          onClose={() => setReassign(null)} onSave={(s, c, n) => void saveReassign(s, c, n)} onRemove={s => void removeReassign(s)} />
      )}
    </div>
  );
};
