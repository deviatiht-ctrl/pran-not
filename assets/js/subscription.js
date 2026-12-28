/* =====================================================================
   PRAN NÒT - subscription.js
   Gestion des abonnements, période d'essai, feature gating & PlopPlop.
   ===================================================================== */
import { db, FUNCTIONS_URL } from './supabase.js';
import { getLang } from './i18n.js';
import { appUrl } from './auth.js';
import { esc, icon } from './utils.js';

let _cachedSub = null;

/** Récupère l'abonnement actif de l'utilisateur connecté (avec son plan). */
export async function getMySubscription(forceRefresh = false) {
  if (_cachedSub && !forceRefresh) return _cachedSub;
  const { data: { session } } = await db.auth.getSession();
  if (!session?.user) return null;

  const { data, error } = await db
    .from('pran_not_subscriptions')
    .select('*, plan:pran_not_plans(*)')
    .eq('user_id', session.user.id)
    .maybeSingle();

  if (error) {
    console.warn('[subscription] fetch error:', error.message);
    return null;
  }

  // Les administrateurs ont un plan illimité par défaut
  const { data: adminRow } = await db
    .from('pran_not_admin_users')
    .select('email')
    .eq('email', session.user.email)
    .maybeSingle();

  if (adminRow) {
    _cachedSub = {
      ...(data || {}),
      user_id: session.user.id,
      plan_id: 'vip',
      status: 'active',
      is_admin_unlimited: true,
      plan: {
        id: 'vip',
        name_ht: 'Admin Ilimite',
        name_fr: 'Admin Illimité',
        price_gds: 0,
        limits: {
          max_notes_per_month: -1,
          max_courses: -1,
          allow_audio_record: true,
          allow_board_ocr: true,
          allow_ai_tutor: true,
          allow_live_share: true,
          ai_daily_quota: 9999,
        },
      },
    };
    return _cachedSub;
  }

  _cachedSub = data;
  return data;
}

/** Retourne true si l'utilisateur est en période d'essai valide. */
export function isTrialActive(sub) {
  if (!sub || sub.status !== 'trialing' || !sub.trial_ends_at) return false;
  return new Date(sub.trial_ends_at).getTime() > Date.now();
}

/** Retourne true si l'utilisateur a un abonnement payant actif. */
export function isPaidActive(sub) {
  if (!sub || sub.status !== 'active') return false;
  if (!sub.current_period_end) return true;
  return new Date(sub.current_period_end).getTime() > Date.now();
}

/** Retourne le nombre de jours restants (essai ou abonnement). */
export function getDaysRemaining(sub) {
  if (!sub) return 0;
  const target = sub.status === 'trialing' ? sub.trial_ends_at : sub.current_period_end;
  if (!target) return 0;
  const diff = new Date(target).getTime() - Date.now();
  return Math.max(0, Math.ceil(diff / (1000 * 60 * 60 * 24)));
}

/**
 * Vérifie si l'utilisateur a accès à une fonctionnalité.
 * @param {object} sub
 * @param {'allow_audio_record'|'allow_board_ocr'|'allow_ai_tutor'|'allow_live_share'} featureKey
 */
export function canUseFeature(sub, featureKey) {
  if (!sub) return false;
  if (!isTrialActive(sub) && !isPaidActive(sub)) return false;
  const limits = sub.plan?.limits || {};
  return Boolean(limits[featureKey]);
}

/** Affiche une bannière d'essai ou d'expiration dans un conteneur donné. */
export function renderTrialBanner(container, sub) {
  if (!container || !sub) return;
  const lang = getLang();
  const days = getDaysRemaining(sub);
  const trial = isTrialActive(sub);
  const paid = isPaidActive(sub);

  if (paid && days > 5) {
    container.innerHTML = '';
    return;
  }

  let badgeText = '';
  let msg = '';
  let tone = 'info';

  if (trial) {
    tone = days <= 2 ? 'warn' : 'info';
    badgeText = lang === 'fr' ? `Essai gratuit · ${days}j` : `Esè gratis · ${days}j`;
    msg = lang === 'fr'
      ? `Il vous reste ${days} jour(s) d'essai gratuit sur le plan Pro. Choisissez un plan pour continuer sans interruption.`
      : `Ou rete ${days} jou nan peryòd esè gratis ou sou plan Pro a. Chwazi yon plan pou w kontinye san koupe.`;
  } else if (paid && days <= 5) {
    tone = 'warn';
    badgeText = lang === 'fr' ? `Expire dans ${days}j` : `Ap fini nan ${days}j`;
    msg = lang === 'fr'
      ? `Votre abonnement expire dans ${days} jour(s). Renouvelez dès maintenant.`
      : `Abònman w lan ap fini nan ${days} jou. Renouvle l kounye a.`;
  } else {
    tone = 'danger';
    badgeText = lang === 'fr' ? 'Essai expiré' : 'Esè a fini';
    msg = lang === 'fr'
      ? 'Votre période d’essai est terminée. Passez à un plan (dès 250 GDS/mois) pour débloquer toutes les fonctionnalités.'
      : 'Peryòd esè w la fini. Chwazi yon plan (apati 250 GDS/mwa) pou w debloke tout fonksyon yo.';
  }

  const cta = lang === 'fr' ? 'Voir les plans' : 'Wè plan yo';
  container.innerHTML = `
    <div class="sub-banner sub-banner--${tone}">
      <div class="sub-banner-left">
        <span class="sub-banner-pill">${icon('sparkles')} ${esc(badgeText)}</span>
        <span class="sub-banner-text">${esc(msg)}</span>
      </div>
      <a class="btn btn-sm btn-primary sub-banner-cta" href="${appUrl('pages/plans.html')}">${esc(cta)} ${icon('arrow-right')}</a>
    </div>
  `;
}

/** Lance un paiement PlopPlop via l'Edge Function plopplop-checkout. */
export async function startPlopPlopCheckout(planId, paymentMethod = 'moncash') {
  const { data: { session } } = await db.auth.getSession();
  if (!session?.access_token) throw new Error('Non connecté');

  const { data, error } = await db.functions.invoke('plopplop-checkout', {
    body: {
      plan_id: planId,
      payment_method: paymentMethod,
      return_url: `${window.location.origin}${appUrl('pages/plans.html')}`,
    },
  });

  if (error) {
    let msg = error.message || 'Erreur lors du paiement';
    try {
      const body = await error.context?.json();
      if (body?.message || body?.error) msg = body.message || body.error;
    } catch {}
    throw new Error(msg);
  }
  return data;
}
