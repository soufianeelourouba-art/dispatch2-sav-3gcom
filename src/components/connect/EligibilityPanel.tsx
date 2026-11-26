import React, { useEffect, useState } from 'react';
import * as XLSX from 'xlsx';
import { checkEligibility, eligibilityLayers, eligibilityPost, type EligibilityCheck } from '../../services/api';
import type { CheckResult, LayerMeta } from '../../domain/geo/types';
import { RUN_CHUNK_ROWS, RUN_KEEP_DAYS, RUN_MAX_ROWS, emptyCounts, type EligibilityRun, type RunCounts } from '../../domain/geo/runs';
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, History, Layers, MapPin, Search, Trash2, Upload, XCircle } from 'lucide-react';

const PRECISION: Record<string, string> = {
  houseNumber: 'numéro vérifié', place: 'lieu nommé', street: 'niveau rue', intersection: 'intersection', locality: 'quartier', administrativeArea: 'ville',
};
const verdictOf = (c: EligibilityCheck) => (c.state === 'introuvable' || !c.result ? 'Introuvable' : c.result.status === 'DANS_ZONE' ? 'Oui' : c.result.status === 'HORS_ZONE' ? 'Non' : 'À confirmer');
const DC_SRC: Record<string, string> = { zone: 'Zone KMZ', polygone: 'Polygone KMZ', plus_proche: 'Zone la plus proche' };

/** Eligibility of addresses (point in a validated KMZ polygon) and, for the manager, KMZ layers. */
export const EligibilityPanel: React.FC<{ isManager: boolean }> = ({ isManager }) => {
  const [layers, setLayers] = useState<LayerMeta[] | null>(null);
  const [runs, setRuns] = useState<EligibilityRun[]>([]);
  const [error, setError] = useState<string | null>(null);
  const load = async () => {
    try {
      const res = await eligibilityLayers();
      setLayers(res.layers);
      setRuns(res.runs ?? []);
    } catch (e: any) {
      setError(e?.message || 'Chargement impossible.');
    }
  };
  useEffect(() => { void load(); }, []);
  const validated = (layers ?? []).filter(l => l.status === 'validee' && l.role === 'eligibilite');

  return (
    <div className="space-y-4">
      {error && <div className="text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">{error}</div>}
      {layers && !validated.length && (
        <div className="flex items-start gap-2 bg-amber-50 border border-amber-200 text-amber-900 rounded-xl px-3 py-2.5 text-xs">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>Aucune couche KMZ n’est encore validée : pas de verdict d’éligibilité possible, et le géocodage ne peut pas se limiter au quartier.
            {isManager ? ' Validez la couche IAM ci-dessous.' : ' Le manager doit valider la couche IAM.'}</span>
        </div>
      )}
      <div className="grid xl:grid-cols-2 gap-4 items-start">
        <SingleCheck />
        <FileCheck onSaved={() => void load()} />
      </div>
      <RunsHistory runs={runs} isManager={isManager} onChanged={() => void load()} />
      {isManager && layers && <LayersAdmin layers={layers} onChanged={load} />}
    </div>
  );
};

// ---------------------------------------------------------------- one address

const SingleCheck: React.FC = () => {
  const [address, setAddress] = useState('');
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<EligibilityCheck | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!address.trim()) return;
    setBusy(true);
    setError(null);
    setRes(null);
    try {
      setRes(await checkEligibility({ address: address.trim() }));
    } catch (err: any) {
      setError(err?.message || 'Vérification impossible.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="bg-white rounded-2xl border border-slate-200/80 p-4 space-y-3">
      <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2"><MapPin className="w-4 h-4" /> Vérifier une adresse</h3>
      <form onSubmit={run} className="flex gap-2">
        <input value={address} onChange={e => setAddress(e.target.value)} className="flex-1 border border-slate-300 rounded-xl px-3 py-2 text-sm"
          placeholder="CASA ANFA ,CASABLANCA SIDI BELYOUT ,Quartier Gauthier ,Rue Taha Houcine ,Numéro 12" />
        <button disabled={busy || !address.trim()} className="px-4 py-2 rounded-xl bg-brand-navy-900 text-white text-sm font-bold disabled:opacity-40 flex items-center gap-1.5">
          <Search className="w-4 h-4" /> {busy ? '…' : 'Vérifier'}
        </button>
      </form>
      <p className="text-[11px] text-slate-500">Format IAM conseillé (province, arrondissement, quartier, voie, numéro) : la recherche est alors limitée au quartier.</p>
      {error && <div className="text-xs font-semibold text-rose-700">{error}</div>}
      {res && <CheckCard res={res} />}
    </section>
  );
};

const CheckCard: React.FC<{ res: EligibilityCheck }> = ({ res }) => {
  const v = verdictOf(res);
  const r = res.result;
  const style = v === 'Oui' ? 'bg-emerald-50 border-emerald-300 text-emerald-900' : v === 'Non' ? 'bg-rose-50 border-rose-300 text-rose-900' : 'bg-slate-50 border-slate-300 text-slate-800';
  return (
    <div className={`rounded-xl border p-3 text-xs space-y-1.5 ${style}`}>
      <div className="flex items-center gap-2 text-base font-bold">
        {v === 'Oui' ? <CheckCircle2 className="w-5 h-5" /> : v === 'Non' ? <XCircle className="w-5 h-5" /> : <AlertTriangle className="w-5 h-5" />}
        {v === 'Oui' ? 'Dans KMZ : éligible' : v === 'Non' ? 'Hors KMZ' : v === 'Introuvable' ? 'Adresse introuvable' : 'À confirmer'}
      </div>
      {res.state === 'introuvable' && <div>{res.message} — aucune position inventée.</div>}
      {r && (
        <>
          <div><b>Adresse trouvée :</b> {r.geocode.label} <span className="opacity-70">({r.geocode.provider ?? r.geocode.source} · {PRECISION[r.geocode.resultType ?? ''] ?? r.geocode.resultType ?? 'manuel'})</span></div>
          <div><b>Position :</b> {r.position.lat.toFixed(6)}, {r.position.lng.toFixed(6)}</div>
          {r.dcArea && <div><b>DC :</b> {r.dcArea.dc} <span className="opacity-70">({DC_SRC[r.dcArea.source]}{r.dcArea.source === 'plus_proche' ? ` à ${Math.round(r.dcArea.distanceM)} m` : ''})</span></div>}
          {r.zone && <div><b>Plaque :</b> {r.zone.label ?? '—'}{r.zone.zo ? ` · ZO ${r.zone.zo}` : ''}</div>}
          {!r.zone && r.nearestZone && <div><b>Plaque la plus proche :</b> {r.nearestZone.label ?? '—'} à {Math.round(r.nearestZone.distanceM)} m</div>}
          {r.reasons.length > 0 && <ul className="list-disc pl-4 opacity-80">{r.reasons.map((x, i) => <li key={i}>{x}</li>)}</ul>}
        </>
      )}
    </div>
  );
};

// ---------------------------------------------------------------- a file

interface Row { index: number; address: string; check: EligibilityCheck | null; error: string | null }

/** One result row of the Excel: the original columns, then the verdict columns. */
function resultRow(rec: Record<string, string>, row: Row | undefined): Record<string, string | number> {
  const c: CheckResult | null = row?.check?.result ?? null;
  return {
    ...rec,
    'Dans KMZ': row?.check ? verdictOf(row.check) : row?.error ? 'Erreur' : '',
    'DC': c?.dcArea?.dc ?? row?.check?.refDc ?? '',
    'Provenance DC': c?.dcArea ? DC_SRC[c.dcArea.source] + (c.dcArea.source === 'plus_proche' ? ` (${Math.round(c.dcArea.distanceM)} m)` : '') : row?.check?.refDc ? 'Quartier de l’adresse (KMZ)' : '',
    'Plaque (KMZ)': c?.zone?.label ?? '',
    'ZO': c?.zone?.zo ?? '',
    'Distance zone la plus proche (m)': c?.zone ? 0 : c?.nearestZone ? Math.round(c.nearestZone.distanceM) : '',
    'Adresse trouvée': c?.geocode.label ?? '',
    'Précision position': c ? `${c.geocode.provider ?? c.geocode.source} · ${PRECISION[c.geocode.resultType ?? ''] ?? c.geocode.resultType ?? ''} (${c.geocodeScore}/100)` : '',
    'Latitude': c ? Number(c.position.lat.toFixed(6)) : '',
    'Longitude': c ? Number(c.position.lng.toFixed(6)) : '',
    'Motifs': c?.reasons.join(' | ') ?? row?.check?.message ?? row?.error ?? '',
  };
}

function countsOf(rows: Row[]): RunCounts {
  const s = emptyCounts();
  for (const r of rows) {
    if (r.error) s.erreur++;
    else if (r.check) {
      const v = verdictOf(r.check);
      if (v === 'Oui') s.oui++;
      else if (v === 'Non') s.non++;
      else s.introuvable++;
    }
  }
  return s;
}

const writeXlsx = (rows: Record<string, unknown>[], filename: string) => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Résultats');
  XLSX.writeFile(wb, filename.replace(/\.(xlsx|xls|csv)$/i, '') + '-eligibilite.xlsx');
};

/**
 * Checks every address of a file, two at a time; the results are saved on the server by blocks of
 * RUN_CHUNK_ROWS rows as they come, so that they stay available 7 days (history below).
 */
const FileCheck: React.FC<{ onSaved: () => void }> = ({ onSaved }) => {
  const [file, setFile] = useState<{ name: string; headers: string[]; records: Record<string, string>[] } | null>(null);
  const [column, setColumn] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const open = async (f: File) => {
    setError(null);
    setRows([]);
    try {
      const wb = XLSX.read(await f.arrayBuffer(), { cellDates: false });
      const records = XLSX.utils.sheet_to_json<Record<string, string>>(wb.Sheets[wb.SheetNames[0]], { defval: '', raw: false });
      if (!records.length) throw new Error('Le fichier ne contient aucune ligne.');
      if (records.length > RUN_MAX_ROWS) throw new Error(`Fichier trop volumineux : ${records.length} lignes (maximum ${RUN_MAX_ROWS.toLocaleString('fr-FR')}).`);
      const headers = Object.keys(records[0]);
      setFile({ name: f.name, headers, records });
      setColumn(headers.find(h => /adres|address/i.test(h)) ?? headers[0]);
    } catch (e: any) {
      setError(e?.message || 'Fichier illisible.');
    }
  };

  const run = async () => {
    if (!file) return;
    setRunning(true);
    setError(null);
    setSaveError(null);
    const out: Row[] = file.records.map((r, index) => ({ index, address: String(r[column] ?? '').trim(), check: null, error: null }));
    setRows([...out]);
    const isDone = (r: Row) => !!(r.check || r.error);
    const chunkCount = Math.ceil(out.length / RUN_CHUNK_ROWS);
    const saved = new Set<number>();
    let runId: string | null = null;
    try {
      runId = (await eligibilityPost<{ run: EligibilityRun }>({ action: 'RUN_START', filename: file.name, column, total: out.length })).run.id;
      onSaved();
    } catch (e: any) {
      setSaveError(`Résultats non enregistrés dans l’historique : ${e?.message || 'erreur'}. Pensez à les exporter.`);
    }
    // Blocks are saved one after the other, in a queue
    let queue: Promise<void> = Promise.resolve();
    const save = (i: number, finished = false) => {
      if (!runId) return;
      saved.add(i);
      const id = runId;
      queue = queue.then(async () => {
        const slice = out.slice(i * RUN_CHUNK_ROWS, (i + 1) * RUN_CHUNK_ROWS);
        try {
          await eligibilityPost({
            action: 'RUN_APPEND', runId: id, index: i, finished,
            rows: slice.map(r => resultRow(file.records[r.index], r)),
            counts: countsOf(out), done: out.filter(isDone).length,
          });
        } catch (e: any) {
          setSaveError(`Enregistrement de l’historique incomplet : ${e?.message || 'erreur'}. Pensez à exporter les résultats.`);
        }
      });
    };
    const settle = (row: Row) => {
      const i = Math.floor(row.index / RUN_CHUNK_ROWS);
      if (!saved.has(i) && out.slice(i * RUN_CHUNK_ROWS, (i + 1) * RUN_CHUNK_ROWS).every(isDone)) save(i);
    };

    let next = 0;
    let stop = false;
    // Two at a time, as in the prototype (quotas of the geocoders)
    const worker = async () => {
      while (!stop && next < out.length) {
        const row = out[next++];
        if (!row.address) row.error = 'Adresse vide';
        else {
          try {
            row.check = await checkEligibility({ address: row.address });
          } catch (e: any) {
            row.error = e?.message || 'Erreur';
            if (/quota|clé|indisponible/i.test(row.error!)) { stop = true; setError(`Traitement interrompu : ${row.error}`); }
          }
        }
        settle(row);
        setRows([...out]);
      }
    };
    await Promise.all([worker(), worker()]);
    // Blocks left (interrupted run), then the final state
    for (let i = 0; i < chunkCount; i++) if (!saved.has(i)) save(i);
    if (runId) {
      saved.delete(chunkCount - 1);
      save(chunkCount - 1, true);
    }
    await queue;
    setRunning(false);
    onSaved();
  };

  const done = rows.filter(r => r.check || r.error).length;
  const summary = countsOf(rows);

  return (
    <section className="bg-white rounded-2xl border border-slate-200/80 p-4 space-y-3">
      <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2"><FileSpreadsheet className="w-4 h-4" /> Vérifier un fichier d’adresses</h3>
      <label className={`flex items-center justify-center gap-2 h-11 rounded-xl text-sm font-bold cursor-pointer ${running ? 'bg-slate-200 text-slate-500' : 'bg-slate-100 hover:bg-slate-200 text-slate-800'}`}>
        <Upload className="w-4 h-4" /> {file ? file.name : 'Choisir un fichier .xlsx ou .csv'}
        <input type="file" accept=".xlsx,.xls,.csv" className="hidden" disabled={running} onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void open(f); }} />
      </label>
      {file && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-slate-600">{file.records.length} lignes · colonne de l’adresse :</span>
          <select value={column} onChange={e => setColumn(e.target.value)} disabled={running} className="border border-slate-300 rounded-lg px-2 py-1.5">
            {file.headers.map(h => <option key={h} value={h}>{h}</option>)}
          </select>
          <button onClick={() => void run()} disabled={running} className="px-3 py-1.5 rounded-lg bg-brand-navy-900 text-white font-bold disabled:opacity-40">
            {running ? `Traitement… ${done} / ${rows.length}` : 'Lancer la vérification'}
          </button>
          {rows.length > 0 && !running && (
            <button onClick={() => writeXlsx(file.records.map((rec, i) => resultRow(rec, rows[i])), file.name)} className="px-3 py-1.5 rounded-lg border border-slate-200 font-semibold">Exporter les résultats</button>
          )}
        </div>
      )}
      {rows.length > 0 && (
        <div className="grid grid-cols-4 gap-2 text-center text-xs">
          <div className="rounded-xl bg-emerald-50 p-2"><div className="text-lg font-bold text-emerald-700">{summary.oui}</div>Dans KMZ</div>
          <div className="rounded-xl bg-rose-50 p-2"><div className="text-lg font-bold text-rose-700">{summary.non}</div>Hors KMZ</div>
          <div className="rounded-xl bg-slate-50 p-2"><div className="text-lg font-bold text-slate-700">{summary.introuvable}</div>Introuvables</div>
          <div className="rounded-xl bg-amber-50 p-2"><div className="text-lg font-bold text-amber-700">{summary.erreur}</div>Erreurs</div>
        </div>
      )}
      {error && <div className="text-xs font-semibold text-rose-700">{error}</div>}
      {saveError && <div className="text-xs font-semibold text-amber-700">{saveError}</div>}
      <p className="text-[11px] text-slate-500">Les résultats sont enregistrés au fur et à mesure et gardés {RUN_KEEP_DAYS} jours (historique ci-dessous). Les réponses des géocodeurs sont mémorisées : relancer le même fichier ne consomme pas de quota.</p>
    </section>
  );
};

// ---------------------------------------------------------------- history of the file checks

const RUN_STATUS: Record<EligibilityRun['status'], [string, string]> = {
  termine: ['Terminée', 'bg-emerald-100 text-emerald-800'],
  en_cours: ['En cours', 'bg-sky-100 text-sky-800'],
  interrompu: ['Interrompue', 'bg-amber-100 text-amber-900'],
};

const RunsHistory: React.FC<{ runs: EligibilityRun[]; isManager: boolean; onChanged: () => void }> = ({ runs, isManager, onChanged }) => {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const download = async (r: EligibilityRun) => {
    setBusy(r.id);
    setError(null);
    try {
      const { rows } = await eligibilityPost<{ rows: Record<string, unknown>[] }>({ action: 'RUN_ROWS', runId: r.id });
      writeXlsx(rows, r.filename);
    } catch (e: any) {
      setError(e?.message || 'Téléchargement impossible.');
    } finally {
      setBusy(null);
    }
  };
  const remove = async (r: EligibilityRun) => {
    if (!confirm(`Supprimer les résultats de « ${r.filename} » ?`)) return;
    setBusy(r.id);
    try {
      await eligibilityPost({ action: 'RUN_DELETE', runId: r.id });
      onChanged();
    } catch (e: any) {
      setError(e?.message || 'Suppression impossible.');
    } finally {
      setBusy(null);
    }
  };
  return (
    <section className="bg-white rounded-2xl border border-slate-200/80 overflow-x-auto">
      <div className="px-4 pt-3 pb-2 flex items-baseline justify-between gap-2">
        <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2"><History className="w-4 h-4" /> Historique des vérifications de fichiers</h3>
        <span className="text-[11px] text-slate-500">gardé {RUN_KEEP_DAYS} jours{isManager ? ' · toutes les vérifications' : ' · vos vérifications'}</span>
      </div>
      {error && <div className="mx-4 mb-2 text-xs font-semibold text-rose-700">{error}</div>}
      {!runs.length ? <p className="px-4 pb-4 text-sm text-slate-500">Aucune vérification sur les {RUN_KEEP_DAYS} derniers jours.</p> : (
        <table className="w-full text-xs min-w-[820px]">
          <thead>
            <tr className="text-[10px] uppercase tracking-wider text-slate-400 text-left border-y border-slate-100">
              <th className="font-bold px-4 py-2">Date</th>
              <th className="font-bold px-2">Fichier</th>
              {isManager && <th className="font-bold px-2">Par</th>}
              <th className="font-bold px-2 text-right">Adresses</th>
              <th className="font-bold px-2 text-right text-emerald-700">Dans KMZ</th>
              <th className="font-bold px-2 text-right text-rose-600">Hors KMZ</th>
              <th className="font-bold px-2 text-right">Introuvables</th>
              <th className="font-bold px-2 text-right text-amber-700">Erreurs</th>
              <th className="font-bold px-2">État</th>
              <th className="font-bold px-2">Supprimé le</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {runs.map(r => (
              <tr key={r.id} className="border-t border-slate-50">
                <td className="px-4 py-1.5 whitespace-nowrap">{new Date(r.createdAt).toLocaleString('fr-FR')}</td>
                <td className="px-2 font-semibold text-slate-900 max-w-64 truncate" title={r.filename}>{r.filename}</td>
                {isManager && <td className="px-2">{r.createdBy}</td>}
                <td className="px-2 text-right tabular-nums">{r.done.toLocaleString('fr-FR')}{r.done < r.total ? ` / ${r.total.toLocaleString('fr-FR')}` : ''}</td>
                <td className="px-2 text-right tabular-nums font-bold text-emerald-700">{r.counts.oui}</td>
                <td className="px-2 text-right tabular-nums font-bold text-rose-600">{r.counts.non}</td>
                <td className="px-2 text-right tabular-nums">{r.counts.introuvable}</td>
                <td className="px-2 text-right tabular-nums text-amber-700">{r.counts.erreur}</td>
                <td className="px-2"><span className={`px-2 py-0.5 rounded-full font-semibold ${RUN_STATUS[r.status][1]}`}>{RUN_STATUS[r.status][0]}</span></td>
                <td className="px-2 text-slate-500 whitespace-nowrap">{new Date(r.expiresAt).toLocaleDateString('fr-FR')}</td>
                <td className="px-2 text-right whitespace-nowrap">
                  <button disabled={busy === r.id} onClick={() => void download(r)} className="px-2.5 py-1 rounded-lg bg-brand-navy-900 text-white font-bold disabled:opacity-40 inline-flex items-center gap-1"><Download className="w-3.5 h-3.5" />Excel</button>
                  <button disabled={busy === r.id} onClick={() => void remove(r)} className="ml-1 p-1 rounded-lg text-slate-400 hover:text-rose-700 hover:bg-rose-50" title="Supprimer"><Trash2 className="w-4 h-4" /></button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
};

// ---------------------------------------------------------------- KMZ layers (manager)

const STATUS: Record<string, [string, string]> = {
  en_attente: ['En attente de validation', 'bg-amber-100 text-amber-900'],
  validee: ['Validée', 'bg-emerald-100 text-emerald-800'],
  rejetee: ['Rejetée', 'bg-slate-200 text-slate-700'],
};

const LayersAdmin: React.FC<{ layers: LayerMeta[]; onChanged: () => Promise<void> }> = ({ layers, onChanged }) => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const importFile = async (f: File) => {
    setBusy(true);
    setError(null);
    try {
      const bytes = new Uint8Array(await f.arrayBuffer());
      let binary = '';
      for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      await eligibilityPost({ action: 'LAYER_IMPORT', filename: f.name, data: btoa(binary) });
      await onChanged();
    } catch (e: any) {
      setError(e?.message || 'Import impossible.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="bg-white rounded-2xl border border-slate-200/80 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2"><Layers className="w-4 h-4" /> Couches KMZ</h3>
        <label className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer flex items-center gap-1.5 ${busy ? 'bg-slate-200 text-slate-500' : 'bg-brand-navy-900 text-white'}`}>
          <Upload className="w-3.5 h-3.5" /> {busy ? 'Import et contrôle…' : 'Importer une couche (.kmz / .kml)'}
          <input type="file" accept=".kmz,.kml" className="hidden" disabled={busy} onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void importFile(f); }} />
        </label>
      </div>
      <p className="text-[11px] text-slate-500">Une couche importée reste « en attente » : elle ne sert aux verdicts et au géocodage qu’après validation par une personne.</p>
      {error && <div className="text-xs font-semibold text-rose-700">{error}</div>}
      {layers.length === 0 && <p className="text-sm text-slate-500">Aucune couche.</p>}
      {layers.map(l => <LayerCard key={l.id} layer={l} onChanged={onChanged} />)}
    </section>
  );
};

const LayerCard: React.FC<{ layer: LayerMeta; onChanged: () => Promise<void> }> = ({ layer, onChanged }) => {
  const keys = layer.report.attributes.map(a => a.key);
  const [mapping, setMapping] = useState(layer.fieldMapping);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = layer.status === 'en_attente';
  const act = async (body: Record<string, unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await eligibilityPost(body);
      await onChanged();
    } catch (e: any) {
      setError(e?.message || 'Action impossible.');
    } finally {
      setBusy(false);
    }
  };
  const [label, style] = STATUS[layer.status];
  return (
    <div className="border border-slate-200 rounded-xl p-3 space-y-2 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <b className="text-sm text-slate-900">{layer.name}</b>
        <span className={`px-2 py-0.5 rounded-full font-bold ${style}`}>{label}</span>
        <span className="text-slate-500">{layer.report.featureCount.toLocaleString('fr-FR')} polygones · importée le {new Date(layer.importedAt).toLocaleString('fr-FR')}</span>
        <button onClick={() => { if (confirm(`Supprimer la couche « ${layer.name} » ?`)) void act({ action: 'LAYER_DELETE', id: layer.id }); }} disabled={busy}
          className="ml-auto p-1.5 rounded-lg text-slate-400 hover:text-rose-700 hover:bg-rose-50" title="Supprimer"><Trash2 className="w-4 h-4" /></button>
      </div>
      {layer.validation && (
        <div className="text-slate-600">{layer.validation.decision === 'validee' ? 'Validée' : 'Rejetée'} par <b>{layer.validation.by}</b> le {new Date(layer.validation.at).toLocaleString('fr-FR')} : « {layer.validation.comment} »</div>
      )}
      <div className="text-slate-600">Attributs : {layer.report.attributes.map(a => `${a.key} (${a.distinct})`).join(', ')}</div>
      {layer.report.warnings.length > 0 && (
        <ul className="list-disc pl-4 text-amber-800">{layer.report.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
      )}
      {pending && (
        <div className="space-y-2 pt-1 border-t border-slate-100">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
            {(['dc', 'label', 'zo', 'secteur'] as const).map(k => (
              <label key={k} className="space-y-0.5">
                <span className="block text-slate-500 font-semibold">{k === 'dc' ? 'Attribut DC (obligatoire)' : k === 'label' ? 'Nom de la plaque' : k === 'zo' ? 'Attribut ZO' : 'Attribut secteur'}</span>
                <select value={mapping[k] ?? ''} onChange={e => setMapping(m => ({ ...m, [k]: e.target.value || null }))} className="w-full border border-slate-300 rounded-lg px-2 py-1.5">
                  <option value="">—</option>
                  {keys.map(x => <option key={x} value={x}>{x}</option>)}
                </select>
              </label>
            ))}
          </div>
          <button onClick={() => void act({ action: 'LAYER_UPDATE', id: layer.id, fieldMapping: mapping, eligibilityFilter: null })} disabled={busy}
            className="px-3 py-1.5 rounded-lg border border-slate-200 font-semibold">Enregistrer les attributs</button>
          <div className="flex flex-wrap gap-2 items-center">
            <input value={comment} onChange={e => setComment(e.target.value)} placeholder="Commentaire (obligatoire) : ex. couche officielle IAM du 07/08/2026"
              className="flex-1 min-w-64 border border-slate-300 rounded-lg px-2.5 py-1.5" />
            <button disabled={busy || !comment.trim() || !layer.fieldMapping.dc} onClick={() => void act({ action: 'LAYER_VALIDATE', id: layer.id, decision: 'validee', comment })}
              className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-bold disabled:opacity-40" title={!layer.fieldMapping.dc ? 'Enregistrez d’abord l’attribut DC' : undefined}>
              Valider comme zone d’éligibilité
            </button>
            <button disabled={busy || !comment.trim()} onClick={() => void act({ action: 'LAYER_VALIDATE', id: layer.id, decision: 'rejetee', comment })}
              className="px-3 py-1.5 rounded-lg bg-slate-200 text-slate-800 font-bold disabled:opacity-40">Rejeter</button>
          </div>
        </div>
      )}
      {error && <div className="font-semibold text-rose-700">{error}</div>}
    </div>
  );
};
