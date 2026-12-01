import React from 'react';
import type { NaRow } from '../../domain/na/payload';
import type { OrienteurActivity, TeamActivity } from '../../domain/na/activity';
import { LITIGE_ALERT_STATES, NA_STAGE_LABELS, type LitigeState, type NaStage, naCategorie } from '../../domain/na/naFollowUp';
import { sectorColor } from '../../domain/connect/colors';
import { AlertTriangle } from 'lucide-react';

const fmt = (n: number) => n.toLocaleString('fr-FR');
const since = (iso: string | null) => {
  if (!iso) return 'jamais';
  const h = (Date.now() - new Date(iso).getTime()) / 3_600_000;
  return h < 1 ? 'il y a moins d’1 h' : h < 24 ? `il y a ${Math.round(h)} h` : `il y a ${Math.floor(h / 24)} j`;
};
type Reseau = '' | 'IAM' | 'Dégroupage';
interface PickFilter { etat?: 'en cours' | 'litige' | 'tous'; stage?: NaStage | null; litige?: LitigeState | 'alerte' | null; bloque?: boolean }

/** IAM against unbundling (Inwi, Orange), side by side, whatever the network filter. */
export const NetworkCompare: React.FC<{ rows: NaRow[]; onPick: (r: Reseau, f: PickFilter) => void }> = ({ rows, onPick }) => {
  const lines: { key: Reseau; label: string; rows: NaRow[]; detail?: string }[] = [
    { key: 'IAM', label: 'IAM', rows: rows.filter(r => r.reseau === 'IAM') },
    {
      key: 'Dégroupage', label: 'Dégroupage', rows: rows.filter(r => r.reseau !== 'IAM'),
      detail: `Inwi ${fmt(rows.filter(r => r.reseau === 'Inwi').length)} · Orange ${fmt(rows.filter(r => r.reseau === 'Orange').length)}`,
    },
  ];
  const cols: { label: string; f: PickFilter; count: (rs: NaRow[]) => number; tone?: string }[] = [
    { label: 'Instance', f: { etat: 'en cours' }, count: rs => rs.filter(r => naCategorie(r) === 'instance').length },
    { label: 'Non affectés', f: { etat: 'en cours', stage: 'non_affecte' }, count: rs => rs.filter(r => naCategorie(r) === 'instance' && r.followUp.stage === 'non_affecte').length, tone: 'text-rose-600' },
    { label: 'En cours terrain', f: { etat: 'en cours' }, count: rs => rs.filter(r => naCategorie(r) === 'instance' && ['affecte', 'rdv', 'tirage', 'raccordement'].includes(r.followUp.stage)).length, tone: 'text-sky-700' },
    { label: 'NF saisis', f: { etat: 'en cours', stage: 'nf' }, count: rs => rs.filter(r => naCategorie(r) === 'instance' && r.followUp.stage === 'nf').length, tone: 'text-emerald-700' },
    { label: 'Litiges Connect', f: { etat: 'litige' }, count: rs => rs.filter(r => r.etat === 'litige').length },
    { label: 'Litiges orienteur', f: { etat: 'litige', bloque: true }, count: rs => rs.filter(r => naCategorie(r) === 'litige_orienteur').length, tone: 'text-amber-600' },
    { label: 'Litiges en alerte', f: { etat: 'litige', litige: 'alerte' }, count: rs => rs.filter(r => r.litigeState && LITIGE_ALERT_STATES.has(r.litigeState)).length, tone: 'text-rose-600' },
  ];
  return (
    <section className="bg-white rounded-2xl border border-slate-200/80 p-4 overflow-x-auto">
      <h3 className="text-sm font-bold text-slate-900 mb-2">IAM / dégroupage</h3>
      <table className="w-full text-sm min-w-[640px]">
        <thead>
          <tr className="text-[10px] uppercase tracking-wider text-slate-400">
            <th className="text-left font-bold pb-1" />
            {cols.map(c => <th key={c.label} className="text-right font-bold pb-1 px-2">{c.label}</th>)}
          </tr>
        </thead>
        <tbody>
          {lines.map(l => (
            <tr key={l.key} className="border-t border-slate-100">
              <td className="py-1.5"><b className="text-slate-900">{l.label}</b>{l.detail && <span className="block text-[11px] text-slate-500">{l.detail}</span>}</td>
              {cols.map(c => {
                const n = c.count(l.rows);
                return (
                  <td key={c.label} className="px-1 text-right">
                    <button disabled={!n} onClick={() => onPick(l.key, c.f)} className={`w-full text-right px-1.5 py-1 rounded-md tabular-nums font-bold hover:bg-slate-100 ${n ? c.tone ?? 'text-slate-900' : 'text-slate-300'}`}>{fmt(n)}</button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
};

/** What each NA team holds and closed: for the manager and the orienteurs. */
export const TeamsActivity: React.FC<{ teams: TeamActivity[] }> = ({ teams }) => (
  <section className="bg-white rounded-2xl border border-slate-200/80 overflow-x-auto">
    <div className="px-4 pt-3 pb-2 flex items-baseline justify-between">
      <h3 className="text-sm font-bold text-slate-900">Avancement par équipe</h3>
      <span className="text-[11px] text-slate-500">tickets en cours chez l’équipe et NF saisis (date du NF)</span>
    </div>
    {!teams.length ? <p className="px-4 pb-4 text-sm text-slate-500">Aucune équipe NA : créez-les dans « Techniciens » avec l’activité NA.</p> : (
      <table className="w-full text-sm min-w-[860px]">
        <thead>
          <tr className="text-[10px] uppercase tracking-wider text-slate-400 border-y border-slate-100">
            <th className="text-left font-bold px-4 py-2">Équipe</th>
            <th className="text-left font-bold px-2">Secteur</th>
            <th className="text-right font-bold px-2">En cours</th>
            <th className="text-left font-bold px-3">Étapes</th>
            <th className="text-right font-bold px-2">NF aujourd’hui</th>
            <th className="text-right font-bold px-2">NF 7 j</th>
            <th className="text-right font-bold px-2">NF 30 j</th>
            <th className="text-right font-bold px-2">Câble 30 j</th>
            <th className="text-left font-bold px-3">Dernière saisie</th>
          </tr>
        </thead>
        <tbody>
          {teams.map(t => (
            <tr key={t.id} className="border-t border-slate-50">
              <td className="px-4 py-1.5 font-bold text-slate-900">{t.name}<span className="ml-1 text-[10px] font-semibold text-slate-400">{t.competences.map(c => (c === 'cablage' ? 'câblage' : 'réalisable')).join(' + ')}</span></td>
              <td className="px-2 text-slate-700"><span className="inline-flex items-center gap-1.5"><span className="w-2 h-2 rounded-full" style={{ background: sectorColor(t.secteur) }} />{t.secteur ?? '—'}</span></td>
              <td className="px-2 text-right font-bold tabular-nums">{fmt(t.enCoursTotal)}</td>
              <td className="px-3 text-[11px] text-slate-600">{Object.entries(t.enCours).map(([s, n]) => `${NA_STAGE_LABELS[s as NaStage]} ${n}`).join(' · ') || '—'}</td>
              <td className="px-2 text-right tabular-nums font-semibold text-emerald-700">{fmt(t.nfToday)}</td>
              <td className="px-2 text-right tabular-nums font-bold text-emerald-700">{fmt(t.nf7d)}</td>
              <td className="px-2 text-right tabular-nums">{fmt(t.nf30d)}</td>
              <td className="px-2 text-right tabular-nums">{t.cable30d ? `${fmt(t.cable30d)} m` : '—'}</td>
              <td className="px-3 text-[11px] text-slate-500">{since(t.lastAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    )}
  </section>
);

/** What each orienteur typed and what is waiting in his sectors: the manager's view. */
export const OrienteursActivity: React.FC<{ orienteurs: OrienteurActivity[] }> = ({ orienteurs }) => (
  <section className="bg-white rounded-2xl border border-slate-200/80 overflow-x-auto">
    <div className="px-4 pt-3 pb-2 flex items-baseline justify-between">
      <h3 className="text-sm font-bold text-slate-900">Suivi des orienteurs</h3>
      <span className="text-[11px] text-slate-500">saisies faites et travail en attente dans leurs secteurs</span>
    </div>
    <table className="w-full text-sm min-w-[860px]">
      <thead>
        <tr className="text-[10px] uppercase tracking-wider text-slate-400 border-y border-slate-100">
          <th className="text-left font-bold px-4 py-2">Orienteur</th>
          <th className="text-left font-bold px-2">Secteurs</th>
          <th className="text-right font-bold px-2">Saisies aujourd’hui</th>
          <th className="text-right font-bold px-2">Saisies 7 j</th>
          <th className="text-right font-bold px-2">NF 7 j</th>
          <th className="text-right font-bold px-2">Actions litige 7 j</th>
          <th className="text-right font-bold px-2 text-rose-600">Non affectés</th>
          <th className="text-right font-bold px-2 text-rose-600">Litiges sans action</th>
          <th className="text-left font-bold px-3">Dernière saisie</th>
        </tr>
      </thead>
      <tbody>
        {orienteurs.map(o => {
          const late = !o.lastAt || Date.now() - new Date(o.lastAt).getTime() > 24 * 3_600_000;
          return (
            <tr key={o.name} className="border-t border-slate-50">
              <td className="px-4 py-1.5 font-bold text-slate-900">{o.name}</td>
              <td className="px-2 text-[11px] text-slate-600">{o.secteurs.join(', ') || '—'}</td>
              <td className={`px-2 text-right tabular-nums font-bold ${o.saisiesToday ? 'text-slate-900' : 'text-rose-600'}`}>{fmt(o.saisiesToday)}</td>
              <td className="px-2 text-right tabular-nums">{fmt(o.saisies7d)}</td>
              <td className="px-2 text-right tabular-nums text-emerald-700">{fmt(o.nf7d)}</td>
              <td className="px-2 text-right tabular-nums">{fmt(o.litigeActions7d)}</td>
              <td className={`px-2 text-right tabular-nums font-bold ${o.nonAffectes ? 'text-rose-600' : 'text-slate-300'}`}>{fmt(o.nonAffectes)}</td>
              <td className={`px-2 text-right tabular-nums font-bold ${o.litigesSansAction ? 'text-rose-600' : 'text-slate-300'}`}>{fmt(o.litigesSansAction)}</td>
              <td className={`px-3 text-[11px] ${late ? 'text-rose-600 font-semibold' : 'text-slate-500'}`}>
                {late && <AlertTriangle className="w-3 h-3 inline mr-1" />}{since(o.lastAt)}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  </section>
);
