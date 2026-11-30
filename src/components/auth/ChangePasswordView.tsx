import React, { useState } from 'react';
import { changeOwnPassword } from '../../services/api';
import { CheckCircle2, KeyRound, LogOut, X } from 'lucide-react';

const input = 'w-full border border-slate-300 rounded-lg px-3 py-2.5 text-sm bg-white';

/** Problems of a new password (empty list = accepted). Same rule as the server. */
export function passwordProblems(pwd: string, confirm: string): string[] {
  const p: string[] = [];
  if (pwd.length < 8) p.push('8 caractères minimum.');
  if (!/[A-Za-z]/.test(pwd) || !/\d/.test(pwd)) p.push('Au moins une lettre et un chiffre.');
  if (confirm && pwd !== confirm) p.push('Les deux mots de passe sont différents.');
  return p;
}

/**
 * Choosing one's own password. Forced at the first sign-in (default password given by the manager),
 * or opened from the menu ("Mot de passe").
 */
export const ChangePasswordView: React.FC<{ forced: boolean; name: string; onClose?: () => void; onLogout: () => void }> = ({ forced, name, onClose, onLogout }) => {
  const [pwd, setPwd] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const problems = passwordProblems(pwd, confirm);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await changeOwnPassword(pwd);
      setDone(true);
      if (!forced) setTimeout(() => onClose?.(), 1200);
    } catch (e: any) {
      setError(e?.message || 'Changement impossible.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={forced ? 'min-h-screen bg-brand-navy-900 flex items-center justify-center p-4' : 'fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4'}>
      <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl p-6 space-y-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-brand-orange-500/10 text-brand-orange-500 flex items-center justify-center shrink-0"><KeyRound className="w-5 h-5" /></div>
          <div className="flex-1">
            <h2 className="font-bold text-slate-900">{forced ? `Bienvenue ${name}` : 'Changer mon mot de passe'}</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {forced ? 'Pour votre sécurité, choisissez votre propre mot de passe avant de commencer. Le mot de passe donné par votre manager ne marchera plus.'
                : 'Votre nouveau mot de passe remplace l’ancien dès maintenant.'}
            </p>
          </div>
          {!forced && <button onClick={onClose} className="p-1 rounded-lg hover:bg-slate-100" aria-label="Fermer"><X className="w-5 h-5" /></button>}
        </div>

        {done ? (
          <div className="flex gap-2 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl px-3 py-2 text-sm">
            <CheckCircle2 className="w-5 h-5 shrink-0" />Mot de passe changé. Utilisez-le à votre prochaine connexion.
          </div>
        ) : (
          <>
            <label className="block text-xs font-semibold text-slate-600">Nouveau mot de passe
              <input type="password" autoComplete="new-password" value={pwd} onChange={e => setPwd(e.target.value)} className={`${input} mt-1`} />
            </label>
            <label className="block text-xs font-semibold text-slate-600">Confirmer le mot de passe
              <input type="password" autoComplete="new-password" value={confirm} onChange={e => setConfirm(e.target.value)} className={`${input} mt-1`}
                onKeyDown={e => { if (e.key === 'Enter' && !problems.length && confirm) void save(); }} />
            </label>
            {pwd && problems.length > 0 && <ul className="text-xs text-amber-700 list-disc pl-5">{problems.map(p => <li key={p}>{p}</li>)}</ul>}
            {error && <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">{error}</div>}
            <button disabled={busy || !!problems.length || !confirm} onClick={() => void save()}
              className="w-full py-2.5 rounded-xl bg-brand-navy-900 text-white font-bold text-sm disabled:opacity-40">
              {busy ? 'Enregistrement…' : 'Enregistrer mon mot de passe'}
            </button>
          </>
        )}
        {forced && (
          <button onClick={onLogout} className="w-full flex items-center justify-center gap-1.5 text-xs text-slate-500 hover:text-slate-900">
            <LogOut className="w-3.5 h-3.5" />Se déconnecter
          </button>
        )}
      </div>
    </div>
  );
};
