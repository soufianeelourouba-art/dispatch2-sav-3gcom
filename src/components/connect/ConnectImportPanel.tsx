import React, { useState } from 'react';
import * as XLSX from 'xlsx';
import { connectImport } from '../../services/api';
import { missingConnectColumns } from '../../domain/connect/connectTickets';
import { connectWorkbookRows } from '../../domain/connect/connectFormat';
import { activity } from '../../domain/connect/sectorRules';
import { CheckCircle2, FileSpreadsheet, Upload } from 'lucide-react';

const fmtDate = (iso?: string | null) => (iso ? iso.replace('T', ' ').replace(/^(\d{4})-(\d{2})-(\d{2})/, '$3/$2/$1') : '—');

export interface ImportMeta { filename: string; rowCount: number; periodFrom: string | null; periodTo: string | null; importedAt: string; importedBy: string }

/**
 * Manager: loads the Connect "suivi FTTH" export of one activity — the SAV dashboard keeps the SAV rows,
 * the NA dashboard the NA rows (raccordements IAM and unbundling). It replaces the previous import of that
 * activity for every user.
 */
export const ConnectImportPanel: React.FC<{ activite: 'SAV' | 'NA'; current: ImportMeta | null; onImported: () => void }> = ({ activite, current, onImported }) => {
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const load = async (file: File) => {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const wb = XLSX.read(await file.arrayBuffer(), { cellDates: false });
      // Old export: one sheet; new export (2026-11-27): sheets "RACC" and "SAV", read together
      const all = connectWorkbookRows(wb.SheetNames.map(n => XLSX.utils.sheet_to_json<Record<string, string>>(wb.Sheets[n], { defval: '', raw: false })))
        .filter(r => String(r['Réf commande'] ?? '').trim() || String(r['Adresse'] ?? '').trim());
      const missing = missingConnectColumns(all.length ? Object.keys(all[0]) : []);
      if (!all.length || missing.length) throw new Error(`Ce fichier ne ressemble pas à un export Connect : colonnes manquantes (${missing.join(', ') || 'aucune ligne'}).`);
      // Only the rows of this dashboard's activity
      const rows = all.filter(r => (activity(r['Type']) === 'SAV') === (activite === 'SAV'));
      if (!rows.length) throw new Error(`Ce fichier ne contient aucun ticket ${activite === 'SAV' ? 'SAV' : 'NA (raccordement)'} : rien n’a été importé.`);
      setProgress({ done: 0, total: rows.length });
      const res = await connectImport(activite, file.name, rows, n => setProgress({ done: n, total: rows.length }));
      const ignored = all.length - rows.length;
      setDone(`${rows.length.toLocaleString('fr-FR')} tickets ${activite} importés.${ignored ? ` ${ignored.toLocaleString('fr-FR')} ticket(s) ${activite === 'SAV' ? 'NA' : 'SAV'} ignoré(s) : importez-les dans le tableau de bord ${activite === 'SAV' ? 'NA' : 'SAV'}.` : ''}${res.votesAdded ? ` Historique SAV enrichi de ${res.votesAdded} ticket(s).` : ''}`);
      onImported();
    } catch (e: any) {
      setError(e?.message || 'Import impossible.');
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-200/80 p-5 space-y-4 max-w-2xl">
      <div className="flex items-start gap-3">
        <div className="w-10 h-10 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0"><FileSpreadsheet className="w-5 h-5" /></div>
        <div className="text-sm">
          <div className="font-bold text-slate-900">Export « suivi FTTH » de Connect — {activite === 'SAV' ? 'SAV' : 'NA (raccordements)'}</div>
          <p className="text-xs text-slate-500 mt-0.5">
            Seuls les tickets {activite === 'SAV' ? 'SAV' : 'NA (raccordements IAM et dégroupage)'} du fichier sont gardés : un export complet ou déjà filtré convient.
            Il remplace l’import {activite} précédent pour tous les utilisateurs, sans toucher au tableau de bord {activite === 'SAV' ? 'NA' : 'SAV'}.
            Chaque ticket reçoit son vrai secteur (DC + adresse) et les corrections enregistrées sont réappliquées{activite === 'SAV' ? ' ; l’historique SAV est enrichi des nouveaux tickets « MAINTENANCE »' : ''}.
          </p>
        </div>
      </div>
      {current && (
        <div className="text-xs bg-slate-50 rounded-xl px-3 py-2 text-slate-600">
          Import {activite} actuel : <b className="text-slate-900">{current.filename}</b> · {current.rowCount.toLocaleString('fr-FR')} lignes ·
          reçus du {fmtDate(current.periodFrom)} au {fmtDate(current.periodTo)} · importé le {new Date(current.importedAt).toLocaleString('fr-FR')} par {current.importedBy}
        </div>
      )}
      <label className={`flex items-center justify-center gap-2 h-12 rounded-xl font-bold text-sm cursor-pointer ${busy ? 'bg-slate-200 text-slate-500' : 'bg-brand-navy-900 text-white hover:bg-brand-navy-800'}`}>
        <Upload className="w-4 h-4" />
        {busy ? (progress ? `Envoi… ${progress.done.toLocaleString('fr-FR')} / ${progress.total.toLocaleString('fr-FR')}` : 'Lecture du fichier…') : `Charger l’export Connect ${activite} (.xlsx)`}
        <input type="file" accept=".xlsx,.xls,.csv" className="hidden" disabled={busy}
          onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void load(f); }} />
      </label>
      {progress && <div className="h-2 rounded-full bg-slate-100 overflow-hidden"><div className="h-full bg-emerald-500" style={{ width: `${(100 * progress.done) / progress.total}%` }} /></div>}
      {error && <div className="text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">{error}</div>}
      {done && <div className="text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2 flex items-center gap-1.5"><CheckCircle2 className="w-4 h-4" />{done}</div>}
    </div>
  );
};
