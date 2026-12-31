/* =====================================================================
   PRAN NÒT - pages/login.js
   Connexion et inscription par email + mot de passe (+ Google si activé).
   ===================================================================== */
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../supabase.js';
import { initI18n, getLang, setLang, t } from '../i18n.js';
import { getSession, getProfile, appUrl } from '../auth.js';
import { ensureFooter } from '../navbar.js';
import { initPwaInstall } from '../pwa.js';
import { icons, icon, toast, setLoading, getParam, esc, pageEnter } from '../utils.js';
import {
  DEFAULT_PLANS,
  fetchActivePlans,
  getSavedSignupPlanChoice,
  saveSignupPlanChoice,
} from '../subscription.js';

const db = window.db;
let mode = 'password'; // 'password' | 'signup'
let plansList = DEFAULT_PLANS;
let selectedPlan = 'trial';

function showAlert(msg, kind = 'warning') {
  const box = document.getElementById('login-alert');
  box.className = `alert alert-${kind} mb-4`;
  box.innerHTML = `${icon(kind === 'success' ? 'check-circle-2' : 'alert-circle')}<div>${esc(msg)}</div>`;
  box.hidden = false;
  icons(box);
}

function hideAlert() {
  const box = document.getElementById('login-alert');
  if (box) box.hidden = true;
}

function mapAuthError(err) {
  const raw = String(err?.message || '').toLowerCase();
  if (raw.includes('invalid login credentials') || raw.includes('invalid email or password')) {
    return t('login.err_invalid_credentials');
  }
  if (raw.includes('already registered') || raw.includes('user already exists')) {
    return t('login.err_already_registered');
  }
  if (raw.includes('at least') && raw.includes('character')) {
    return t('login.err_weak_password');
  }
  if (raw.includes('email not confirmed')) {
    return t('login.err_email_not_confirmed');
  }
  if (raw.includes('rate limit') || err?.status === 429) {
    return t('login.err_rate_limit');
  }
  return err?.message || t('errors.generic');
}

async function redirectAfterAuth() {
  const next = getParam('next');
  try {
    const profile = await getProfile(true);
    if (profile && !profile.onboarded) {
      location.replace(appUrl('onboarding.html'));
      return;
    }
  } catch { /* continuer vers dashboard */ }

  if (next && next.startsWith('/') && !next.startsWith('//')) {
    location.replace(next);
  } else {
    location.replace(appUrl('pages/dashboard.html'));
  }
}

function bindPasswordToggle(btnId, inputId) {
  const btn = document.getElementById(btnId);
  const input = document.getElementById(inputId);
  if (!btn || !input) return;
  btn.addEventListener('click', () => {
    const nextType = input.type === 'password' ? 'text' : 'password';
    input.type = nextType;
    btn.innerHTML = icon(nextType === 'text' ? 'eye-off' : 'eye');
    btn.setAttribute('aria-label', t(nextType === 'text' ? 'login.hide_password' : 'login.show_password'));
    icons(btn);
  });
}

async function detectGoogleProvider() {
  try {
    const res = await fetch(`${SUPABASE_URL}/auth/v1/settings`, {
      headers: { apikey: SUPABASE_ANON_KEY },
    });
    if (!res.ok) return;
    const settings = await res.json();
    if (settings?.external?.google) {
      const divider = document.getElementById('auth-divider');
      const gBtn = document.getElementById('google-btn');
      if (divider) divider.hidden = false;
      if (gBtn) gBtn.hidden = false;
    }
  } catch { /* garder Google masqué si hors-ligne */ }
}

(async () => {
  const tabs = document.querySelectorAll('[role="tab"]');
  const loginCard = document.querySelector('.login-card');
  const nameField = document.getElementById('name-field');
  const passInput = document.getElementById('password');
  const passHint = document.getElementById('pass-hint');
  const confirmField = document.getElementById('confirm-password-field');
  const confirmInput = document.getElementById('confirm-password');
  const planPickerField = document.getElementById('plan-picker-field');
  const planPickerEl = document.getElementById('signup-plan-picker');
  const submitLabel = document.querySelector('#submit-btn span');
  const form = document.getElementById('auth-form');
  const submitBtn = document.getElementById('submit-btn');

  // Initialiser le choix de plan depuis ?plan=... ou localStorage
  const planParam = (getParam('plan') || '').trim().toLowerCase();
  const validIds = new Set(['trial', ...plansList.map((p) => p.id)]);
  if (planParam && validIds.has(planParam)) {
    selectedPlan = planParam;
    saveSignupPlanChoice(selectedPlan);
  } else {
    const saved = getSavedSignupPlanChoice();
    selectedPlan = validIds.has(saved) ? saved : 'trial';
  }

  let formReady = false;

  function updateSubmitLabel() {
    if (!formReady || !submitLabel) return;
    if (mode !== 'signup') {
      submitLabel.textContent = t('login.submit_login');
      return;
    }
    if (selectedPlan === 'trial') {
      submitLabel.textContent = t('login.submit_signup_trial');
      return;
    }
    const chosen = plansList.find((p) => p.id === selectedPlan);
    if (chosen) {
      const lang = getLang();
      const planName = lang === 'fr' ? chosen.name_fr : chosen.name_ht;
      submitLabel.textContent = t('login.submit_signup_plan', {
        plan: planName,
        price: chosen.price_gds,
      });
    } else {
      submitLabel.textContent = t('login.submit_signup');
    }
  }

  function renderPlanPicker() {
    if (!planPickerEl) return;
    const lang = getLang();
    const isTrialSelected = selectedPlan === 'trial';
    const trialTitle = lang === 'fr' ? 'Essai gratuit 7 jours (Plan Pro)' : 'Esè gratis 7 jou (Plan Pro)';
    const trialSub = lang === 'fr'
      ? 'Accès complet Plan Pro · Sans carte bancaire'
      : 'Aksè konplè Plan Pro · San kat labank ni angajman';
    const trialPeriod = lang === 'fr' ? 'pendant 7 jours' : 'pandan 7 jou';
    const recLabel = lang === 'fr' ? 'Recommandé' : 'Rekòmande';
    const popLabel = lang === 'fr' ? 'Populaire' : 'Pi Popilè';
    const perMonth = lang === 'fr' ? '/ mois' : '/ mwa';

    const paidHtml = plansList.map((plan) => {
      const name = lang === 'fr' ? plan.name_fr : plan.name_ht;
      const tagline = lang === 'fr' ? plan.tagline_fr : plan.tagline_ht;
      const checked = selectedPlan === plan.id;
      return `
        <label class="signup-plan-card ${checked ? 'is-selected' : ''}" data-plan-choice="${esc(plan.id)}">
          <input type="radio" name="signup_plan" value="${esc(plan.id)}" ${checked ? 'checked' : ''}>
          <span class="signup-plan-check" aria-hidden="true">${icon('check')}</span>
          ${plan.is_popular ? `<span class="signup-plan-pop">${esc(popLabel)}</span>` : ''}
          <span class="signup-plan-name">${esc(name)}</span>
          <span class="signup-plan-amount">${esc(String(plan.price_gds))} <small>GDS ${esc(perMonth)}</small></span>
          <span class="signup-plan-sub">${esc(tagline)}</span>
        </label>
      `;
    }).join('');

    planPickerEl.innerHTML = `
      <label class="signup-plan-card signup-plan-card--trial ${isTrialSelected ? 'is-selected' : ''}" data-plan-choice="trial">
        <input type="radio" name="signup_plan" value="trial" ${isTrialSelected ? 'checked' : ''}>
        <div class="signup-plan-trial-info">
          <div class="signup-plan-title-row">
            <span class="signup-plan-name">${esc(trialTitle)}</span>
            <span class="signup-plan-pill">${esc(recLabel)}</span>
          </div>
          <span class="signup-plan-sub">${esc(trialSub)}</span>
        </div>
        <div style="display:flex;align-items:center;gap:10px;flex-shrink:0;">
          <div class="signup-plan-price-badge">
            <strong>0 GDS</strong>
            <small>${esc(trialPeriod)}</small>
          </div>
          <span class="signup-plan-check" aria-hidden="true">${icon('check')}</span>
        </div>
      </label>
      <div class="signup-plan-grid">${paidHtml}</div>
    `;

    planPickerEl.querySelectorAll('input[name="signup_plan"]').forEach((radio) => {
      radio.addEventListener('change', () => {
        selectedPlan = radio.value;
        saveSignupPlanChoice(selectedPlan);
        planPickerEl.querySelectorAll('.signup-plan-card').forEach((card) => {
          card.classList.toggle('is-selected', card.dataset.planChoice === selectedPlan);
        });
        updateSubmitLabel();
      });
    });

    icons(planPickerEl);
    updateSubmitLabel();
  }

  function applyMode(nextMode) {
    mode = nextMode === 'signup' ? 'signup' : 'password';
    const isSignup = mode === 'signup';
    tabs.forEach((b) => b.setAttribute('aria-selected', b.dataset.mode === mode ? 'true' : 'false'));
    if (loginCard) loginCard.classList.toggle('is-signup', isSignup);
    nameField.hidden = !isSignup;
    confirmField.hidden = !isSignup;
    passHint.hidden = !isSignup;
    if (planPickerField) planPickerField.hidden = !isSignup;
    confirmInput.required = isSignup;
    passInput.autocomplete = isSignup ? 'new-password' : 'current-password';
    updateSubmitLabel();
  }

  if (getParam('mode') === 'signup' || planParam) {
    applyMode('signup');
  }

  tabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      hideAlert();
      applyMode(tab.dataset.mode);
    });
  });

  bindPasswordToggle('toggle-pass-btn', 'password');
  bindPasswordToggle('toggle-confirm-btn', 'confirm-password');

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!formReady) return;
    hideAlert();
    const email = document.getElementById('email').value.trim();
    const password = passInput.value;
    const confirm = confirmInput.value;
    const fullName = document.getElementById('full-name').value.trim();

    if (!email || !password) {
      showAlert(t('errors.required'), 'warning');
      return;
    }

    if (mode === 'signup') {
      if (password.length < 6) {
        showAlert(t('login.err_weak_password'), 'warning');
        passInput.focus();
        return;
      }
      if (password !== confirm) {
        showAlert(t('login.password_mismatch'), 'warning');
        confirmInput.focus();
        return;
      }
    }

    setLoading(submitBtn, true);
    try {
      if (mode === 'signup') {
        saveSignupPlanChoice(selectedPlan);
        const { data, error } = await db.auth.signUp({
          email,
          password,
          options: {
            data: {
              full_name: fullName || undefined,
              selected_plan: selectedPlan,
            },
            emailRedirectTo: appUrl('onboarding.html'),
          },
        });
        if (error) throw error;
        if (data.session) {
          await redirectAfterAuth();
        } else {
          showAlert(t('login.signup_check_email'), 'success');
        }
      } else {
        if (!navigator.onLine) {
          // Si l'utilisateur est hors-ligne, vérifier s'il a un profil local ou lui permettre d'accéder
          const rawProfile = localStorage.getItem('prannot.profile');
          const rawUser = localStorage.getItem('prannot.last_user');
          if (rawProfile || rawUser) {
            toast(t('login.offline_notice'), 'info');
            await redirectAfterAuth();
            return;
          }
          // Si aucun compte local, créer un profil offline pour cet email
          const offlineUser = { id: crypto.randomUUID ? crypto.randomUUID() : 'offline-' + Date.now(), email };
          localStorage.setItem('prannot.last_user', JSON.stringify(offlineUser));
          const offlineProfile = {
            id: offlineUser.id,
            email,
            full_name: email.split('@')[0],
            faculty_id: 'autre',
            level: 'L1',
            university: 'Inivèsite',
            language: getLang(),
            onboarded: true,
          };
          localStorage.setItem('prannot.profile', JSON.stringify(offlineProfile));
          toast(t('login.offline_notice'), 'info');
          await redirectAfterAuth();
          return;
        }
        const { error } = await db.auth.signInWithPassword({ email, password });
        if (error) throw error;
        await redirectAfterAuth();
      }
    } catch (err) {
      const msg = mapAuthError(err);
      showAlert(msg, 'error');
      toast(msg, 'error');
    } finally {
      setLoading(submitBtn, false);
    }
  });

  await initI18n();
  formReady = true;
  renderPlanPicker();
  applyMode(mode);
  ensureFooter();
  initPwaInstall({ showBanner: true });
  icons();
  pageEnter();

  // Charger les plans à jour depuis Supabase en arrière-plan
  fetchActivePlans().then((fresh) => {
    if (Array.isArray(fresh) && fresh.length) {
      plansList = fresh;
      const freshIds = new Set(['trial', ...plansList.map((p) => p.id)]);
      if (!freshIds.has(selectedPlan)) selectedPlan = 'trial';
      renderPlanPicker();
    }
  }).catch(() => {});

  const langBtn = document.getElementById('login-lang-btn');
  langBtn.textContent = getLang().toUpperCase();
  langBtn.addEventListener('click', async () => {
    await setLang(getLang() === 'ht' ? 'fr' : 'ht', { persistProfile: false });
    langBtn.textContent = getLang().toUpperCase();
    renderPlanPicker();
    applyMode(mode);
  });

  if (getParam('admin') === 'denied') showAlert(t('login.admin_denied'), 'error');
  if (getParam('banned') === '1') showAlert(t('login.banned'), 'error');

  const existing = await getSession();
  if (existing) {
    await redirectAfterAuth();
    return;
  }

  db.auth.onAuthStateChange(async (event, session) => {
    if (event === 'SIGNED_IN' && session) {
      await redirectAfterAuth();
    }
  });

  detectGoogleProvider();

  document.getElementById('offline-access-btn')?.addEventListener('click', async () => {
    let rawUser = localStorage.getItem('prannot.last_user');
    let rawProfile = localStorage.getItem('prannot.profile');
    if (!rawUser || !rawProfile) {
      const guestId = crypto.randomUUID ? crypto.randomUUID() : 'offline-guest-' + Date.now();
      const guest = { id: guestId, email: 'etidyan@prannot.ht' };
      const profile = {
        id: guestId,
        email: 'etidyan@prannot.ht',
        full_name: 'Etidyan Hors-ligne',
        faculty_id: 'autre',
        level: 'L1',
        university: 'Inivèsite',
        language: getLang(),
        onboarded: true,
      };
      localStorage.setItem('prannot.last_user', JSON.stringify(guest));
      localStorage.setItem('prannot.profile', JSON.stringify(profile));
    }
    toast(t('login.offline_notice'), 'info');
    await redirectAfterAuth();
  });

  document.getElementById('google-btn')?.addEventListener('click', async () => {
    const gBtn = document.getElementById('google-btn');
    if (mode === 'signup') saveSignupPlanChoice(selectedPlan);
    setLoading(gBtn, true);
    try {
      const { error } = await db.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: appUrl('login.html'),
          queryParams: {
            access_type: 'offline',
            prompt: 'select_account',
          },
        },
      });
      if (error) throw error;
    } catch (err) {
      setLoading(gBtn, false);
      toast(mapAuthError(err), 'error');
    }
  });
})();
