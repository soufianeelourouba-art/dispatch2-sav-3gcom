import type { LitigeState, NaStage } from '../../domain/na/naFollowUp';

export const STAGE_CHIP: Record<NaStage, string> = {
  non_affecte: 'bg-rose-100 text-rose-800',
  affecte: 'bg-orange-100 text-orange-800',
  rdv: 'bg-amber-100 text-amber-900',
  tirage: 'bg-sky-100 text-sky-800',
  raccordement: 'bg-indigo-100 text-indigo-800',
  nf: 'bg-emerald-100 text-emerald-800',
};
export const LITIGE_CHIP: Record<LitigeState, string> = {
  sans_action: 'bg-rose-600 text-white',
  iam_sans_reponse: 'bg-rose-100 text-rose-800',
  traitement_retard: 'bg-rose-100 text-rose-800',
  en_attente_iam: 'bg-amber-100 text-amber-900',
  en_traitement: 'bg-sky-100 text-sky-800',
};
