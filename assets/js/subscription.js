/* =====================================================================
   PRAN NÒT - subscription.js
   Gestion des abonnements, période d'essai, feature gating & PlopPlop.
   ===================================================================== */
import { db, FUNCTIONS_URL } from './supabase.js';
import { getLang } from './i18n.js';
import { appUrl } from './auth.js';
import { esc, icon } from './utils.js';

let _cachedSub = null;
let _cachedPlans = null;

export const SIGNUP_PLAN_STORAGE_KEY = 'prannot.signup_plan_choice';

export const DEFAULT_PLANS = [
  {
    id: 'starter',
    name_ht: 'Esansyèl',
    name_fr: 'Essentiel',
    tagline_ht: 'Pou pran nòt pwòp chak jou',
    tagline_fr: 'Pour prendre des notes propres chaque jour',
    price_gds: 250,
    duration_days: 30,
    is_popular: false,
    sort_order: 1,
    features_ht: [
      'Jiska 30 nòt pa mwa',
      'Jiska 5 kou aktif',
      'Flashcards & Quiz de baz',
      'Ekspòtasyon PDF',
      'Pa gen anrejistreman pwofesè',
      'Pa gen foto tablo (OCR)',
    ],
    features_fr: [
      "Jusqu'à 30 notes par mois",
      "Jusqu'à 5 cours actifs",
      'Flashcards & Quiz de base',
      'Exportation PDF',
      "Pas d'enregistrement professeur",
      'Pas de photo tableau (OCR)',
    ],
  },
  {
    id: 'pro',
    name_ht: 'Etidyan Pro',
    name_fr: 'Étudiant Pro',
    tagline_ht: 'Anrejistre pwofesè w + foto tablo ak AI',
    tagline_fr: 'Enregistrez vos profs + photo tableau avec IA',
    price_gds: 500,
    duration_days: 30,
    is_popular: true,
    sort_order: 2,
    features_ht: [
      'Nòt ak kou ilimite',
      'Anrejistreman pwofesè + Transkripsyon AI',
      'Foto tablo (OCR entèlijan)',
      'Titè AI pèsonèl (60 rekèt/jou)',
      'Flashcards & Egzamen AI otomatik',
    ],
    features_fr: [
      'Notes et cours illimités',
      'Enregistrement professeur + Transcription IA',
      'Photo tableau (OCR intelligent)',
      'Tuteur IA personnel (60 req/jour)',
      'Flashcards & Examens IA automatiques',
    ],
  },
  {
    id: 'vip',
    name_ht: 'Ekselans VIP',
    name_fr: 'Excellence VIP',
    tagline_ht: 'Tout puisans Pran Nòt san limit',
    tagline_fr: 'Toute la puissance de Pran Nòt sans limite',
    price_gds: 1000,
    duration_days: 30,
    is_popular: false,
    sort_order: 3,
    features_ht: [
      'Tout sa ki nan Etidyan Pro',
      'Titè AI Priyoritè (250 rekèt/jou)',
      'Klas Live & Pataj Nòt an dirèk',
      'Rapèl WhatsApp & Rezime otomatik',
      'Sipò VIP priyoritè',
    ],
    features_fr: [
      'Tout ce qui est dans Étudiant Pro',
      'Tuteur IA Prioritaire (250 req/jour)',
      'Cours Live & Partage de notes en direct',
      'Rappels WhatsApp & Résumés automatiques',
      'Support VIP prioritaire',
    ],
  },
];

const DEFAULT_PLANS_BY_ID = new Map(DEFAULT_PLANS.map((p) => [p.id, p]));

function cleanPlanField(val, fallback) {
  if (typeof val === 'string') {
    return val.includes('\uFFFD') && typeof fallback === 'string' ? fallback : val;
  }
  if (Array.isArray(val)) {
    const hasCorrupt = val.some((item) => typeof item === 'string' && item.includes('\uFFFD'));
    return hasCorrupt && Array.isArray(fallback) ? fallback : val;
  }
  return val;
}

function sanitizePlanRow(row) {
  const def = DEFAULT_PLANS_BY_ID.get(row?.id);
  if (!def) return row;
  return {
    ...row,
    name_ht: cleanPlanField(row.name_ht, def.name_ht),
    name_fr: cleanPlanField(row.name_fr, def.name_fr),
    tagline_ht: cleanPlanField(row.tagline_ht, def.tagline_ht),
    tagline_fr: cleanPlanField(row.tagline_fr, def.tagline_fr),
    description_ht: cleanPlanField(row.description_ht, def.description_ht || def.tagline_ht),
    description_fr: cleanPlanField(row.description_fr, def.description_fr || def.tagline_fr),
    features_ht: cleanPlanField(row.features_ht, def.features_ht),
    features_fr: cleanPlanField(row.features_fr, def.features_fr),
  };
}

/** Récupère les plans d'abonnement actifs (avec repli statique hors-ligne). */
export async function fetchActivePlans(forceRefresh = false) {
  if (_cachedPlans && !forceRefresh) return _cachedPlans;
  try {
    const { data, error } = await db
      .from('pran_not_plans')
      .select('*')
      .eq('is_active', true)
      .order('sort_order', { ascending: true });
    if (!error && Array.isArray(data)) {
      _cachedPlans = data.map(sanitizePlanRow);
      return _cachedPlans;
    }
  } catch { /* fallback */ }
  return DEFAULT_PLANS;
}

export function getSavedSignupPlanChoice() {
  try {
    const val = localStorage.getItem(SIGNUP_PLAN_STORAGE_KEY);
    return val || 'trial';
  } catch {
    return 'trial';
  }
}

export function saveSignupPlanChoice(planId) {
  try {
    localStorage.setItem(SIGNUP_PLAN_STORAGE_KEY, planId || 'trial');
  } catch { /* ignore */ }
}

export function clearSignupPlanChoice() {
  try {
    localStorage.removeItem(SIGNUP_PLAN_STORAGE_KEY);
  } catch { /* ignore */ }
}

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

const TRIAL_BANNER_DISMISS_KEY = 'prannot.trial_banner_dismissed';

export function isTrialBannerDismissed() {
  try {
    return sessionStorage.getItem(TRIAL_BANNER_DISMISS_KEY) === '1';
  } catch {
    return false;
  }
}

/** Affiche une bannière d'essai ou d'expiration dans un conteneur donné. */
export function renderTrialBanner(container, sub, { variant = 'compact', dismissible = false } = {}) {
  if (!container || !sub || sub.is_admin_unlimited) {
    if (container) container.innerHTML = '';
    return;
  }
  const lang = getLang();
  const days = getDaysRemaining(sub);
  const trial = isTrialActive(sub);
  const paid = isPaidActive(sub);

  if (paid && days > 5) {
    container.innerHTML = '';
    return;
  }

  const isExpired = !trial && !paid;
  if (dismissible && !isExpired && isTrialBannerDismissed()) {
    container.innerHTML = '';
    return;
  }

  let badgeText = '';
  let title = '';
  let msg = '';
  let cta = '';
  let tone = 'trial';
  let showProgress = false;
  let progressPct = 100;
  let progressLabel = '';

  if (trial) {
    tone = days <= 2 ? 'warn' : 'trial';
    showProgress = true;
    progressPct = Math.max(8, Math.min(100, Math.round((days / 7) * 100)));
    badgeText = lang === 'fr'
      ? `Essai gratuit · ${days}j restant${days > 1 ? 's' : ''}`
      : `Esè gratis · ${days} jou rete`;
    title = lang === 'fr'
      ? (days <= 2 ? 'Votre essai gratuit se termine bientôt' : 'Vous profitez de l’essai gratuit Plan Pro')
      : (days <= 2 ? 'Esè gratis ou a prèske fini' : 'Ou sou Esè Gratis Plan Pro a');
    msg = lang === 'fr'
      ? 'Passez à un plan dès 250 GDS/mois (MonCash / Natcash) pour garder toutes vos notes et outils IA sans interruption.'
      : 'Chwazi yon plan apati 250 GDS/mwa (MonCash / Natcash) pou w kontinye itilize nòt ou yo ak tout zouti IA san koupe.';
    cta = lang === 'fr' ? 'Choisir un plan' : 'Chwazi yon plan';
    progressLabel = lang === 'fr' ? `${days} / 7 jours restants` : `${days} / 7 jou rete`;
  } else if (paid && days <= 5) {
    tone = 'warn';
    badgeText = lang === 'fr' ? `Expire dans ${days}j` : `Ap fini nan ${days} jou`;
    title = lang === 'fr' ? 'Votre abonnement arrive à échéance' : 'Abònman w lan prèske ekspire';
    msg = lang === 'fr'
      ? `Il vous reste ${days} jour${days > 1 ? 's' : ''}. Vous pourrez renouveler votre plan dès l’échéance ou changer de formule.`
      : `Ou rete ${days} jou sou plan ou a. W ap ka renouvle l lè l ekspire oswa chwazi yon lòt plan.`;
    cta = lang === 'fr' ? 'Voir les plans' : 'Wè plan yo';
  } else {
    tone = 'danger';
    badgeText = lang === 'fr' ? 'Essai expiré' : 'Esè gratis la fini';
    title = lang === 'fr' ? 'Votre période d’essai gratuit est terminée' : 'Peryòd esè gratis ou a fini';
    msg = lang === 'fr'
      ? 'Choisissez un plan dès 250 GDS/mois avec MonCash ou Natcash pour débloquer toutes vos fonctionnalités.'
      : 'Chwazi yon plan apati 250 GDS/mwa ak MonCash oswa Natcash pou w debloke tout fonksyonalite w yo.';
    cta = lang === 'fr' ? 'Activer un plan' : 'Aktive yon plan';
  }

  const isHero = variant === 'hero';
  const perksHtml = isHero && (trial || isExpired)
    ? `<div class="sub-banner-perks">
        <span>${icon('camera')} ${esc(lang === 'fr' ? 'OCR Tableau' : 'OCR Tablo')}</span>
        <span>${icon('mic')} ${esc(lang === 'fr' ? 'Audio + IA' : 'Odyo + IA')}</span>
        <span>${icon('sparkles')} ${esc(lang === 'fr' ? 'Tuteur IA' : 'Titè IA')}</span>
      </div>`
    : '';

  const progressHtml = showProgress
    ? `<div class="sub-banner-progress">
        <div class="sub-banner-progress-track"><span style="width:${progressPct}%"></span></div>
        <span class="sub-banner-progress-label">${esc(progressLabel)}</span>
      </div>`
    : '';

  const dismissHtml = dismissible && !isExpired
    ? `<button type="button" class="sub-banner-close" data-sub-banner-dismiss aria-label="${esc(lang === 'fr' ? 'Masquer pour cette session' : 'Kache pou sesyon sa a')}">${icon('x')}</button>`
    : '';

  container.innerHTML = `
    <div class="sub-banner sub-banner--${tone} ${isHero ? 'sub-banner--hero' : 'sub-banner--compact'}" role="region" aria-label="${esc(badgeText)}">
      <div class="sub-banner-glow" aria-hidden="true"></div>
      <div class="sub-banner-left">
        <div class="sub-banner-top">
          <span class="sub-banner-pill">
            <span class="sub-banner-dot" aria-hidden="true"></span>
            ${icon('sparkles')}
            <span>${esc(badgeText)}</span>
          </span>
          ${perksHtml}
        </div>
        <div class="sub-banner-title">${esc(title)}</div>
        <p class="sub-banner-text">${esc(msg)}</p>
        ${progressHtml}
      </div>
      <div class="sub-banner-right">
        <a class="btn btn-primary sub-banner-cta" href="${appUrl('pages/plans.html')}">
          <span>${esc(cta)}</span>
          ${icon('arrow-right')}
        </a>
        <span class="sub-banner-price-hint">${esc(lang === 'fr' ? 'Dès 250 GDS / mois' : 'Apati 250 GDS / mwa')}</span>
      </div>
      ${dismissHtml}
    </div>
  `;

  if (dismissible && !isExpired) {
    container.querySelector('[data-sub-banner-dismiss]')?.addEventListener('click', () => {
      try { sessionStorage.setItem(TRIAL_BANNER_DISMISS_KEY, '1'); } catch { /* ignore */ }
      container.innerHTML = '';
    });
  }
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
