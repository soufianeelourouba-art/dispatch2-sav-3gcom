import React, { useCallback, useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import type { Ticket, User } from '../../types';
import { store } from '../../services/storage';
import { connectCancelCorrection, connectCorrection, connectDashboard, connectExportRows, geocodeConnectBatch } from '../../services/api';
import { DC_LABELS, DC_SECTORS, fold } from '../../domain/connect/sectorRules';
import { HORS_ZONE, isDegroupage } from '../../domain/connect/connectTickets';
import { sectorColor } from '../../domain/connect/colors';
import type { ConnectDashboard, ConnectRow, CorrectionRow } from '../../domain/connect/payload';
import { VolumeCards, type ActiviteFiltre, type EtatFiltre, type ReseauFiltre, type VolumeGroup } from './VolumeCards';
import { SectorMap } from './SectorMap';
import { ConnectTicketList } from './ConnectTicketList';
import { ReassignDialog, type ReassignRequest } from './ReassignDialog';
import { ReconciliationPanel } from './ReconciliationPanel';
import { ConnectImportPanel } from './ConnectImportPanel';
import { CorrectionsPanel } from './CorrectionsPanel';
import { EligibilityPanel } from './EligibilityPanel';
import { PilotagePanel } from './PilotagePanel';
import { AlertTriangle, CheckCircle2, ChevronRight, Download, MapPin, RefreshCw, Search, X } from 'lucide-react';

type Tab = 'pilotage' | 'dashboard' | 'gaps' | 'corrections' | 'eligibility' | 'import';
type OperateurFiltre = '' | 'IAM' | 'Dégroupage' | 'Inwi' | 'Orange';

const fmt = (n: number) => n.toLocaleString('fr-FR');
const ETATS: { key: EtatFiltre; label: string }[] = [
  { key: 'en cours', label: 'Instance' },
  { key: 'litige', label: 'Litige' },
  { key: 'ouverts', label: 'Instance + litige' },
  { key: 'hors zone', label: 'Hors zone' },
];
const ACTIVITES: { key: ActiviteFiltre; label: string }[] = [
  { key: 'SAV', label: 'SAV' },
  { key: 'Production', label: 'NA' },
  { key: 'toutes', label: 'SAV + NA' },
];
const fmtPeriod = (iso?: string | null) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '—');
const activiteLabel = (a: ActiviteFiltre) => ACTIVITES.find(x => x.key === a)!.label;

/**
 * "Suivi Connect": what is still open in the official Connect export (instance or litige — closed tickets
 * are not shown), by DC then true sector, map, list; reconciliation with the dispatch; shared corrections.
 */
export const ConnectView: React.FC<{ currentUser: User; onOpenTicketHistory: (t: Ticket) => void }> = ({ onOpenTicketHistory }) => {
  const [data, setData] = useState<ConnectDashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('pilotage');

  const [activite, setActivite] = useState<ActiviteFiltre>('SAV');
  const [etat, setEtat] = useState<EtatFiltre>('en cours');
  const [operateur, setOperateur] = useState<OperateurFiltre>('');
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
  const [geocoding, setGeocoding] = useState<{ done: number; total: number } | null>(null);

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

  // Closed tickets are never shown on this screen (the server does not send them)
  const tickets = useMemo(() => (data?.tickets ?? []).filter(t => t.etat !== 'clos'), [data]);
  const statuts = useMemo(() => [...new Set(tickets.map(t => t.statut))].sort(), [tickets]);
  const matches = useCallback((t: ConnectRow) => {
    const q = fold(search);
    return (!q || fold(`${t.ref} ${t.adresse} ${t.technicien} ${t.etape}`).includes(q))
      && (!statut || t.statut === statut)
      && (!attente || t.attenteChez === attente)
      && (!ecartOnly || t.ecart);
  }, [search, statut, attente, ecartOnly]);
  const matchesReseau = useCallback((t: ConnectRow) =>
    !operateur || (operateur === 'Dégroupage' ? isDegroupage(t.reseau) : t.reseau === operateur), [operateur]);

  // Cards: every open ticket in zone (with the search filters, not the network one), so that SAV / NA and IAM /
  // unbundling are always all visible
  const cardBase = useMemo(() => tickets.filter(t => !t.horsZone && matches(t)), [tickets, matches]);
  const horsZoneCount = useMemo(() => tickets.filter(t => t.horsZone && matches(t) && matchesReseau(t)).length, [tickets, matches, matchesReseau]);

  // Map and list: the activity and state chosen
  const filtered = useMemo(() => tickets.filter(t =>
    (etat === 'hors zone' ? t.horsZone : !t.horsZone && (etat === 'ouverts' || t.etat === etat))
    && (activite === 'toutes' || t.activite === activite)
    && matches(t) && matchesReseau(t)), [tickets, etat, activite, matches, matchesReseau]);

  const visibleDcs = useMemo(() => {
    const known = Object.keys(DC_SECTORS);
    return data?.scope ? known.filter(d => DC_SECTORS[d].some(s => data.scope!.includes(s))) : known;
  }, [data?.scope]);

  const dcGroups: VolumeGroup[] = useMemo(() => visibleDcs.map(d => ({
    key: d,
    label: DC_LABELS[d] ?? d,
    note: `${DC_SECTORS[d].length} secteurs`,
    tickets: cardBase.filter(t => fold(t.dc) === d),
  })), [visibleDcs, cardBase]);

  const sectorGroups: VolumeGroup[] = useMemo(() => {
    if (!dc) return [];
    const inDcCards = cardBase.filter(t => fold(t.dc) === dc);
    const names = (DC_SECTORS[dc] ?? []).filter(s => !data?.scope || data.scope.includes(s));
    const groups: VolumeGroup[] = names.map(s => {
      const ts = inDcCards.filter(t => t.secteur === s);
      const doubt = ts.filter(t => t.confiance === 'à vérifier').length;
      return { key: s, label: s, color: sectorColor(s), tickets: ts, note: doubt ? `dont ${fmt(doubt)} à vérifier` : undefined, contacts: data?.sectorContacts[s] ?? [] };
    });
    const none = inDcCards.filter(t => !t.secteur);
    if (none.length) groups.push({ key: '__none', label: 'Non classés', note: 'À réaffecter', tickets: none });
    return groups;
  }, [dc, cardBase, data]);

  const inDc = useMemo(() => (dc ? filtered.filter(t => fold(t.dc) === dc) : filtered), [filtered, dc]);
  const scope = useMemo(() => (secteur ? inDc.filter(t => (secteur === '__none' ? !t.secteur : t.secteur === secteur)) : inDc), [inDc, secteur]);
  const listed = useMemo(() => (quartier ? scope.filter(t => t.loc?.quartier === quartier) : scope), [scope, quartier]);
  const sortedList = useMemo(() => [...listed].sort((a, b) => (b.attenteJours ?? -1) - (a.attenteJours ?? -1)), [listed]);

  const ecarts = tickets.filter(t => t.ecart && !t.horsZone).length;
  const doubts = tickets.filter(t => t.confiance === 'à vérifier' && !t.horsZone).length;
  const absentCount = data?.gaps.filter(g => g.kinds.includes('ABSENT_DISPATCH')).length ?? 0;

  const pick = (level: 'dc' | 'secteur') => (key: string, a: ActiviteFiltre, e: EtatFiltre, r: ReseauFiltre) => {
    if (level === 'dc') { setDc(key); setSecteur(null); } else { setSecteur(key); }
    setQuartier(null);
    setActivite(a);
    setEtat(e);
    setOperateur(r);
  };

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
  const removeReassign = async (scopeKind: 'ticket' | 'quartier') => {
    if (!reassign) return;
    const s = reassign.ticket ?? reassign.zoneTickets[0];
    await cancelCorrection({ scope: scopeKind, key: scopeKind === 'ticket' ? s.ref : s.zone! });
    setReassign(null);
  };

  const scopeLabel = [dc ? DC_LABELS[dc] ?? dc : 'Toutes les DC', secteur ? (secteur === '__none' ? 'Non classés' : secteur) : null, quartier].filter(Boolean).join(' › ');
  const selectionLabel = `${activiteLabel(activite)} · ${ETATS.find(e => e.key === etat)!.label}${operateur ? ` · ${operateur}` : ''}`;

  const exportSelection = async () => {
    setExporting(true);
    try {
      const { rows } = await connectExportRows(sortedList.map(t => t.ref));
      const raw = new Map(rows.map(r => [String(r['Réf commande']), r]));
      const out = sortedList.map(t => ({
        'Vrai secteur': t.horsZone ? 'Hors zone' : t.secteur ?? '(non classé)',
        'Activité': t.activite === 'Production' ? 'NA' : 'SAV',
        'Réseau': t.reseau,
        'État': t.etat === 'en cours' ? 'Instance' : t.etat,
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

  // Addresses of the selection without a position: geocoded on the server, 5 at a time
  const toLocate = sortedList.filter(t => !t.gps && !t.geo);
  const locateAddresses = async () => {
    const refs = toLocate.map(t => t.ref);
    setGeocoding({ done: 0, total: refs.length });
    let found = 0;
    try {
      for (let i = 0; i < refs.length; i += 5) {
        const { results, stopped } = await geocodeConnectBatch(refs.slice(i, i + 5));
        found += results.filter(r => r.geo.found).length;
        setGeocoding({ done: Math.min(refs.length, i + 5), total: refs.length });
        if (stopped) { setError(`Géocodage interrompu : ${stopped}`); break; }
      }
      setNotice(`${found} adresse(s) placée(s) sur la carte ; les autres restent introuvables (aucune position inventée).`);
      await load();
    } catch (e: any) {
      setError(e?.message || 'Géocodage impossible.');
    } finally {
      setGeocoding(null);
    }
  };

  const openDispatchTicket = (id: string) => {
    const t = store.getTicketById(id);
    if (t) onOpenTicketHistory(t);
  };

  const tabs: [Tab, string, number | null][] = [
    ['pilotage', 'Pilotage', null],
    ['dashboard', 'Volumes et carte', null],
    ['gaps', 'Rapprochement', absentCount],
    ['corrections', 'Corrections', data?.corrections.length ?? 0],
    ['eligibility', 'Éligibilité', null],
    ...(data?.canImport ? [['import', 'Import Connect', null] as [Tab, string, null]] : []),
  ];

  if (loading && !data) return <div className="p-10 text-center text-sm text-slate-500">Chargement du suivi Connect…</div>;

  return (
    <div className="space-y-4">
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

      {tab === 'import' && data?.canImport && <ConnectImportPanel current={data.import} onImported={() => { void load(); setTab('pilotage'); }} />}
      {tab === 'eligibility' && <EligibilityPanel isManager={!!data?.canImport} />}
      {tab === 'corrections' && <CorrectionsPanel corrections={data?.corrections ?? []} onCancel={cancelCorrection} />}
      {tab === 'gaps' && data && <ReconciliationPanel gaps={data.gaps} sectorContacts={data.sectorContacts} onOpenDispatchTicket={openDispatchTicket} />}

      {tab === 'pilotage' && data?.import && (
        <PilotagePanel tickets={tickets} sectorContacts={data.sectorContacts} scope={data.scope} onOpenDispatchTicket={openDispatchTicket} />
      )}

      {(tab === 'dashboard' || tab === 'pilotage') && !data?.import && (
        <div className="bg-white rounded-2xl border border-slate-200/80 p-10 text-center text-sm text-slate-500">
          Aucun export Connect chargé.{data?.canImport ? ' Chargez-le dans l’onglet « Import Connect ».' : ' Le manager doit charger l’export Connect.'}
        </div>
      )}

      {tab === 'dashboard' && data?.import && (
        <>
          {/* Breadcrumb */}
          <nav className="flex flex-wrap items-center gap-1 text-sm" aria-label="Niveau">
            <button onClick={() => { setDc(null); setSecteur(null); setQuartier(null); }} className={!dc ? 'font-bold text-slate-900' : 'text-brand-navy-700 hover:underline'}>Toutes les DC</button>
            {dc && <><ChevronRight className="w-4 h-4 text-slate-400" /><button onClick={() => { setSecteur(null); setQuartier(null); }} className={!secteur ? 'font-bold text-slate-900' : 'text-brand-navy-700 hover:underline'}>{DC_LABELS[dc] ?? dc}</button></>}
            {secteur && <><ChevronRight className="w-4 h-4 text-slate-400" /><button onClick={() => setQuartier(null)} className={!quartier ? 'font-bold text-slate-900' : 'text-brand-navy-700 hover:underline'}>{secteur === '__none' ? 'Non classés' : secteur}</button></>}
            {quartier && <><ChevronRight className="w-4 h-4 text-slate-400" /><span className="font-bold text-slate-900">{quartier}</span></>}
            <span className="ml-auto text-[11px] text-slate-500">
              Tickets clos et terminés masqués · {fmt(doubts)} à vérifier · <span className="text-rose-600">{fmt(ecarts)} secteurs Connect faux</span>{horsZoneCount > 0 && ` · ${fmt(horsZoneCount)} hors zone`}
            </span>
          </nav>

          {/* 1. Three DC (or the sectors of the chosen DC) */}
          {!dc
            ? <VolumeCards groups={dcGroups} selected={null} filter={{ activite, etat, reseau: operateur === 'IAM' || operateur === 'Dégroupage' ? operateur : '' }} onOpen={k => { setDc(k); setSecteur(null); setQuartier(null); }} onPick={pick('dc')} />
            : <VolumeCards groups={sectorGroups} selected={secteur} filter={{ activite, etat, reseau: operateur === 'IAM' || operateur === 'Dégroupage' ? operateur : '' }} onPick={pick('secteur')} />}

          {/* Filters of the map and the list */}
          <div className="bg-white rounded-2xl border border-slate-200/80 p-3 flex flex-wrap items-center gap-2 text-xs">
            <div className="flex gap-1 p-1 bg-slate-100 rounded-xl">
              {ACTIVITES.map(a => (
                <button key={a.key} onClick={() => setActivite(a.key)} className={`px-3 py-1.5 rounded-lg font-bold ${activite === a.key ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'}`}>{a.label}</button>
              ))}
            </div>
            <div className="flex gap-1 p-1 bg-slate-100 rounded-xl overflow-x-auto">
              {ETATS.map(e => (
                <button key={e.key} onClick={() => setEtat(e.key)}
                  className={`px-3 py-1.5 rounded-lg font-bold whitespace-nowrap ${etat === e.key ? (e.key === 'litige' ? 'bg-rose-600 text-white' : 'bg-white text-slate-900 shadow-xs') : e.key === 'litige' ? 'text-rose-700' : 'text-slate-600'}`}>
                  {e.label}
                </button>
              ))}
            </div>
            <select value={operateur} onChange={e => setOperateur(e.target.value as OperateurFiltre)} className="border border-slate-200 rounded-xl px-2.5 py-2 bg-white" aria-label="Réseau">
              <option value="">IAM + dégroupage</option>
              <option value="IAM">IAM</option>
              <option value="Dégroupage">Dégroupage (Inwi + Orange)</option>
              <option value="Inwi">Inwi</option>
              <option value="Orange">Orange</option>
            </select>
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

          {/* 2. Map */}
          <SectorMap tickets={scope} fitKey={`${dc}|${secteur}`} onPickQuartier={setQuartier} onReassignZone={openReassignZone} />

          {/* 3. List */}
          <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 border-b border-slate-100">
              <h3 className="text-sm font-bold text-slate-900">{scopeLabel} · {selectionLabel} · {fmt(listed.length)} tickets</h3>
              <div className="flex items-center gap-2">
                {quartier && <button onClick={() => setQuartier(null)} className="text-xs font-semibold text-brand-navy-700 hover:underline">retirer le filtre quartier</button>}
                {(toLocate.length > 0 || geocoding) && (
                  <button onClick={() => void locateAddresses()} disabled={!!geocoding}
                    title="Géocodage des adresses (Geoapify puis HERE), sur le serveur ; les réponses sont mémorisées"
                    className="px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-1.5 disabled:opacity-60">
                    <MapPin className="w-3.5 h-3.5" /> {geocoding ? `Localisation… ${geocoding.done} / ${geocoding.total}` : `Localiser les adresses (${fmt(toLocate.length)})`}
                  </button>
                )}
                <button onClick={() => void exportSelection()} disabled={exporting || !listed.length}
                  className="px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-1.5 disabled:opacity-40">
                  <Download className="w-3.5 h-3.5" /> {exporting ? 'Export…' : `Exporter (${fmt(listed.length)})`}
                </button>
              </div>
            </div>
            <ConnectTicketList key={`${dc}|${secteur}|${quartier}|${etat}|${activite}`} tickets={sortedList} onReassign={openReassignTicket} />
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
