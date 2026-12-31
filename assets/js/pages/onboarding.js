/* =====================================================================
   PRAN NÒT - pages/onboarding.js
   Onboarding en 4 étapes : identité, faculté + niveau, préférences, abonnement & essai gratuit.
   ===================================================================== */
import '../supabase.js';
import { requireAuth, updateProfile, appUrl } from '../auth.js';
import { t, getLang, setLang, applyI18n } from '../i18n.js';
import { ensureFooter } from '../navbar.js';
import { icons, icon, esc, toast, setLoading, pageEnter, normalizeWhatsAppPhone } from '../utils.js';
import { attachUniversityPicker, universityPatch } from '../universities.js';
import {
  DEFAULT_PLANS,
  fetchActivePlans,
  getSavedSignupPlanChoice,
  clearSignupPlanChoice,
} from '../subscription.js';

const db = window.db;
let step = 1;
const TOTAL = 4;
let plansList = DEFAULT_PLANS;
let currentUserId = null;
let selectedPlan = 'trial';
let languageRadioTouched = false;

function onboardingPlanKey(userId) {
  return userId ? `prannot.onb_plan:${userId}` : null;
}

function getOnboardingPlanChoice(userId) {
  const key = onboardingPlanKey(userId);
  if (!key) return null;
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function saveOnboardingPlanChoice(userId, planId) {
  const key = onboardingPlanKey(userId);
  if (!key) return;
  try {
    localStorage.setItem(key, planId || 'trial');
  } catch { /* ignore */ }
}

function clearOnboardingPlanChoice(userId) {
  const key = onboardingPlanKey(userId);
  if (!key) return;
  try {
    localStorage.removeItem(key);
  } catch { /* ignore */ }
}

const DEFAULT_FACULTIES = [
  { id: 'medecine', name_fr: 'Médecine', name_ht: 'Medsin', icon: 'stethoscope' },
  { id: 'droit', name_fr: 'Droit', name_ht: 'Dwa', icon: 'scale' },
  { id: 'sciences_eco', name_fr: 'Sciences Économiques', name_ht: 'Syans Ekonomik', icon: 'trending-up' },
  { id: 'sciences_info', name_fr: 'Sciences Informatiques', name_ht: 'Syans Enfòmatik', icon: 'cpu' },
  { id: 'genie', name_fr: 'Génie', name_ht: 'Jeni', icon: 'compass' },
  { id: 'agronomie', name_fr: 'Agronomie', name_ht: 'Agwonomi', icon: 'sprout' },
  { id: 'lettres', name_fr: 'Lettres', name_ht: 'Lèt ak Syans Imèn', icon: 'book-open' },
  { id: 'education', name_fr: 'Sciences de l’Éducation', name_ht: 'Syans Edikasyon', icon: 'graduation-cap' },
  { id: 'sciences_infirmieres', name_fr: 'Sciences Infirmières', name_ht: 'Syans Enfimyè', icon: 'heart-pulse' },
  { id: 'pharmacie', name_fr: 'Pharmacie', name_ht: 'Famasi', icon: 'pill' },
  { id: 'odontologie', name_fr: 'Odontologie', name_ht: 'Odontoloji', icon: 'shield-plus' },
  { id: 'autre', name_fr: 'Autre', name_ht: 'Lòt fakilte', icon: 'layers' },
];

function getDisplayLang() {
  return getLang();
}

function updateFinishBtnLabel() {
  const finishSpan = document.querySelector('#finish-btn span');
  if (!finishSpan) return;
  if (selectedPlan === 'trial') {
    const label = t('onboarding.finish_btn_trial');
    finishSpan.textContent = label === 'onboarding.finish_btn_trial'
      ? (getDisplayLang() === 'fr' ? 'Démarrer mon essai gratuit (7 jours)' : 'Kòmanse esè gratis 7 jou mwen')
      : label;
    return;
  }
  const chosen = plansList.find((p) => p.id === selectedPlan);
  if (chosen) {
    const label = t('onboarding.finish_btn_plan', { price: chosen.price_gds });
    finishSpan.textContent = label === 'onboarding.finish_btn_plan'
      ? (getDisplayLang() === 'fr' ? `Continuer vers le paiement (${chosen.price_gds} GDS)` : `Kontinye pou peye (${chosen.price_gds} GDS)`)
      : label;
  } else {
    finishSpan.textContent = t('onboarding.finish_btn');
  }
}

function renderOnboardingPlans() {
  const container = document.getElementById('onb-plans-container');
  if (!container) return;
  const lang = getDisplayLang();
  const isTrial = selectedPlan === 'trial';

  const trialTitle = lang === 'fr' ? 'Essai gratuit 7 jours — Plan Pro' : 'Esè gratis 7 jou — Plan Pro';
  const recBadge = lang === 'fr' ? 'Recommandé' : 'Rekòmande';
  const noCommitBadge = lang === 'fr' ? 'Sans carte bancaire' : 'San kat labank';
  const trialPeriod = lang === 'fr' ? 'pendant 7 jours' : 'pandan 7 jou';
  const trialPerks = lang === 'fr'
    ? [
        'Notes et cours illimités',
        'Enregistrement prof + Transcription IA',
        'Photo tableau (OCR intelligent)',
        'Tuteur IA personnel (60 req/jour)',
      ]
    : [
        'Nòt ak kou ilimite',
        'Anrejistreman pwofesè + Transkripsyon IA',
        'Foto tablo (OCR entèlijan)',
        'Titè IA pèsonèl (60 rekèt/jou)',
      ];
  const dividerLabel = lang === 'fr'
    ? 'Ou choisissez un abonnement mensuel (MonCash / Natcash)'
    : 'Oswa chwazi yon abònman chak mwa (MonCash / Natcash)';
  const popLabel = lang === 'fr' ? 'Populaire' : 'Pi Popilè';
  const perMonth = lang === 'fr' ? 'mois' : 'mwa';

  const paidHtml = plansList.map((plan) => {
    const name = lang === 'fr' ? plan.name_fr : plan.name_ht;
    const tagline = lang === 'fr' ? plan.tagline_fr : plan.tagline_ht;
    const features = (lang === 'fr' ? plan.features_fr : plan.features_ht) || [];
    const checked = selectedPlan === plan.id;

    const featuresHtml = features.map((feat) => {
      const isLocked = /^(Pa gen|Pas d)/i.test(feat);
      return `
        <li class="${isLocked ? 'is-locked' : ''}">
          <span class="onb-feat-icon ${isLocked ? 'onb-feat-icon--no' : 'onb-feat-icon--ok'}">
            ${icon(isLocked ? 'x-circle' : 'check-circle-2')}
          </span>
          <span>${esc(feat)}</span>
        </li>
      `;
    }).join('');

    return `
      <label class="onb-plan-card ${checked ? 'is-selected' : ''}" data-plan-choice="${esc(plan.id)}">
        <input type="radio" name="onb_plan" value="${esc(plan.id)}" ${checked ? 'checked' : ''}>
        ${plan.is_popular ? `<span class="onb-plan-pop">${esc(popLabel)}</span>` : ''}
        <span class="onb-plan-check" aria-hidden="true">${icon('check')}</span>
        <div class="onb-plan-name">${esc(name)}</div>
        <p class="onb-plan-tagline">${esc(tagline)}</p>
        <div class="onb-plan-price-row">
          <span class="onb-plan-price">${esc(String(plan.price_gds))}</span>
          <span class="onb-plan-currency">GDS</span>
          <span class="onb-plan-period">/ ${esc(perMonth)}</span>
        </div>
        <ul class="onb-plan-features">${featuresHtml}</ul>
      </label>
    `;
  }).join('');

  container.innerHTML = `
    <label class="onb-plan-card onb-trial-card ${isTrial ? 'is-selected' : ''}" data-plan-choice="trial">
      <input type="radio" name="onb_plan" value="trial" ${isTrial ? 'checked' : ''}>
      <span class="onb-plan-check" aria-hidden="true">${icon('check')}</span>
      <div class="onb-trial-left">
        <div class="onb-trial-badges">
          <span class="badge badge-accent">${icon('gift')} ${esc(recBadge)}</span>
          <span class="badge badge-success">${esc(noCommitBadge)}</span>
        </div>
        <div class="onb-trial-title">${esc(trialTitle)}</div>
        <ul class="onb-trial-perks">
          ${trialPerks.map((p) => `<li>${icon('check-circle-2')}<span>${esc(p)}</span></li>`).join('')}
        </ul>
      </div>
      <div class="onb-trial-right">
        <div class="onb-trial-price">
          <strong>0 GDS</strong>
          <span>${esc(trialPeriod)}</span>
        </div>
      </div>
    </label>

    <div class="divider-text my-4"><span>${esc(dividerLabel)}</span></div>

    <div class="onb-plans-grid">${paidHtml}</div>
  `;

  container.querySelectorAll('input[name="onb_plan"]').forEach((radio) => {
    radio.addEventListener('change', () => {
      selectedPlan = radio.value;
      saveOnboardingPlanChoice(currentUserId, selectedPlan);
      container.querySelectorAll('.onb-plan-card').forEach((card) => {
        card.classList.toggle('is-selected', card.dataset.planChoice === selectedPlan);
      });
      updateFinishBtnLabel();
    });
  });

  icons(container);
  updateFinishBtnLabel();
}

function renderStep() {
  document.querySelectorAll('[data-step]').forEach((sec) => {
    sec.hidden = Number(sec.dataset.step) !== step;
  });
  const mainEl = document.querySelector('main.app-main.narrow');
  if (mainEl) mainEl.classList.toggle('onb-main--wide', step === 4);
  const prevBtn = document.getElementById('prev-btn');
  const nextBtn = document.getElementById('next-btn');
  const finishBtn = document.getElementById('finish-btn');
  if (prevBtn) prevBtn.hidden = step === 1;
  if (nextBtn) nextBtn.hidden = step === TOTAL;
  if (finishBtn) finishBtn.hidden = step !== TOTAL;
  if (step === TOTAL) updateFinishBtnLabel();
  const pct = Math.round((step / TOTAL) * 100);
  const label = document.getElementById('step-label');
  if (label) {
    const translated = t('onboarding.step_of', { step, total: TOTAL });
    label.textContent = translated === 'onboarding.step_of' ? `${step} / ${TOTAL}` : translated;
  }
  const pctEl = document.getElementById('step-pct');
  if (pctEl) pctEl.textContent = `${pct}%`;
  const barEl = document.getElementById('step-bar');
  if (barEl) barEl.style.width = `${pct}%`;
}

(async () => {
  renderStep();

  let ready = false;
  const form = document.getElementById('onboarding-form');
  const prevBtn = document.getElementById('prev-btn');
  const nextBtn = document.getElementById('next-btn');
  const finishBtn = document.getElementById('finish-btn');
  const levelSel = document.getElementById('onb-level');
  // The submit handler lives outside readyPromise's callback, so keep the
  // picker promise in the enclosing scope for the final profile update.
  let uniListPromise = Promise.resolve(null);

  const readyPromise = (async () => {
    const { user, profile } = await requireAuth({ requireOnboarded: false });
    ensureFooter();
    pageEnter();

    // Charger les plans actifs depuis Supabase (repli statique hors-ligne)
    currentUserId = user?.id || null;
    plansList = await fetchActivePlans();
    const validIds = new Set(['trial', ...plansList.map((p) => p.id)]);
    const ownChoice = getOnboardingPlanChoice(currentUserId);
    const metaChoice = user?.user_metadata?.selected_plan;
    const savedSignupChoice = getSavedSignupPlanChoice();
    if (ownChoice && validIds.has(ownChoice)) {
      selectedPlan = ownChoice;
    } else if (metaChoice && validIds.has(metaChoice)) {
      selectedPlan = metaChoice;
    } else if (validIds.has(savedSignupChoice)) {
      selectedPlan = savedSignupChoice;
    } else {
      selectedPlan = 'trial';
    }

    const langBtn = document.getElementById('onb-lang-btn');
    let faculties = DEFAULT_FACULTIES;
    const levels = ['L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'master'];

    function refreshLocalizedLists() {
      const curLang = getLang();
      const facGridEl = document.getElementById('faculty-grid');
      if (facGridEl) {
        facGridEl.querySelectorAll('input[name="faculty_id"]').forEach((radio) => {
          const f = faculties.find((item) => item.id === radio.value);
          const span = radio.closest('label')?.querySelector('span');
          if (f && span) span.textContent = curLang === 'fr' ? f.name_fr : f.name_ht;
        });
      }
      if (levelSel) {
        const curLevel = levelSel.value;
        levelSel.innerHTML = levels
          .map((lv) => `<option value="${lv}" ${curLevel === lv ? 'selected' : ''}>${esc(t(`onboarding.levels.${lv}`))}</option>`)
          .join('');
      }
    }

    if (langBtn) {
      langBtn.textContent = getLang().toUpperCase();
      langBtn.addEventListener('click', async () => {
        const nextLang = getLang() === 'ht' ? 'fr' : 'ht';
        await setLang(nextLang, { persistProfile: false });
        langBtn.textContent = nextLang.toUpperCase();
        if (!languageRadioTouched) {
          document.querySelectorAll('input[name="language"]').forEach((r) => {
            r.checked = r.value === nextLang;
          });
        }
        applyI18n(document);
        refreshLocalizedLists();
        renderOnboardingPlans();
        renderStep();
      });
    }

    const nameInput = document.getElementById('onb-name');
    const uniInput = document.getElementById('onb-uni');
    const waInput = document.getElementById('onb-whatsapp');
    if (profile?.full_name && nameInput && !nameInput.value.trim()) nameInput.value = profile.full_name;
    if (profile?.university && uniInput && !uniInput.value.trim()) uniInput.value = profile.university;
    uniListPromise = attachUniversityPicker(uniInput);
    if (profile?.whatsapp_phone && waInput && !waInput.value.trim()) waInput.value = profile.whatsapp_phone;
    const waToggle = document.getElementById('onb-notify-wa');
    if (waToggle && !waToggle.dataset.userTouched) {
      waToggle.checked = profile?.notify_whatsapp !== false;
    }

    // Facultés depuis DB (avec repli statique)
    try {
      const { data } = await db.from('pran_not_faculties').select('*').order('position');
      if (data?.length) faculties = data;
    } catch { /* fallback */ }

    const lang = getLang();
    const facGrid = document.getElementById('faculty-grid');
    const customFacBox = document.getElementById('custom-faculty-box');
    const customFacInput = document.getElementById('onb-custom-faculty');
    const customUniInput = document.getElementById('onb-custom-uni');
    const selectedFac = profile?.faculty_id || 'medecine';

    function toggleCustomFacultyBox() {
      const currentSelected = form.querySelector('input[name="faculty_id"]:checked')?.value;
      if (customFacBox) {
        customFacBox.hidden = currentSelected !== 'autre';
        if (currentSelected === 'autre') {
          if (customUniInput && !customUniInput.value.trim() && uniInput?.value.trim()) {
            customUniInput.value = uniInput.value.trim();
          }
        }
      }
    }

    if (facGrid) {
      facGrid.innerHTML = faculties.map((f) => `
        <label class="option">
          <input type="radio" name="faculty_id" value="${esc(f.id)}" ${f.id === selectedFac ? 'checked' : ''}>
          ${icon(f.icon || 'graduation-cap')}
          <span class="text-sm">${esc(lang === 'fr' ? f.name_fr : f.name_ht)}</span>
        </label>`).join('');

      facGrid.querySelectorAll('input[name="faculty_id"]').forEach((radio) => {
        radio.addEventListener('change', toggleCustomFacultyBox);
      });
      toggleCustomFacultyBox();
    }

    // Niveaux
    if (levelSel) {
      levelSel.innerHTML = levels.map((lv) => `<option value="${lv}" ${profile?.level === lv ? 'selected' : ''}>${esc(t(`onboarding.levels.${lv}`))}</option>`).join('');
    }

    if (!languageRadioTouched) {
      document.querySelectorAll('input[name="language"]').forEach((r) => {
        r.checked = r.value === getLang();
      });
    }

    renderOnboardingPlans();
    icons();
    ready = true;
    renderStep();
    return { profile };
  })();

  document.getElementById('onb-notify-wa')?.addEventListener('change', (e) => {
    e.currentTarget.dataset.userTouched = '1';
  });
  document.querySelectorAll('input[name="language"]').forEach((r) => {
    r.addEventListener('change', async () => {
      languageRadioTouched = true;
      await setLang(r.value, { persistProfile: false });
      const langBtnEl = document.getElementById('onb-lang-btn');
      if (langBtnEl) langBtnEl.textContent = r.value.toUpperCase();
      applyI18n(document);
      renderOnboardingPlans();
      renderStep();
    });
  });

  prevBtn?.addEventListener('click', () => {
    if (step > 1) { step--; renderStep(); }
  });

  nextBtn?.addEventListener('click', async () => {
    if (!ready) {
      setLoading(nextBtn, true);
      try { await readyPromise; } catch { setLoading(nextBtn, false); return; }
      setLoading(nextBtn, false);
    }
    if (step === 1) {
      const name = document.getElementById('onb-name')?.value?.trim() || '';
      const rawWa = document.getElementById('onb-whatsapp')?.value?.trim() || '';
      if (!name || !rawWa) {
        toast(t('errors.required'), 'warning');
        return;
      }
      try {
        normalizeWhatsAppPhone(rawWa);
      } catch {
        toast(t('profile.whatsapp_invalid'), 'warning');
        return;
      }
    }
    if (step === 2) {
      const selectedFac = form.querySelector('input[name="faculty_id"]:checked')?.value;
      if (selectedFac === 'autre') {
        const customFac = document.getElementById('onb-custom-faculty')?.value?.trim();
        const customUni = document.getElementById('onb-custom-uni')?.value?.trim();
        if (!customFac) {
          toast(t('onboarding.custom_faculty_label'), 'warning');
          return;
        }
        if (customUni) {
          const uniInput = document.getElementById('onb-uni');
          if (uniInput) uniInput.value = customUni;
        }
      }
    }
    if (step < TOTAL) { step++; renderStep(); }
  });

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (step < TOTAL) {
      nextBtn?.click();
      return;
    }
    setLoading(finishBtn, true);
    try {
      await readyPromise;
      const fullName = document.getElementById('onb-name')?.value?.trim() || '';
      let university = document.getElementById('onb-uni')?.value?.trim() || '';
      if (!fullName) {
        step = 1;
        renderStep();
        toast(t('errors.required'), 'warning');
        setLoading(finishBtn, false);
        return;
      }
      const facultyId = form.querySelector('input[name="faculty_id"]:checked')?.value || 'autre';
      const customFac = document.getElementById('onb-custom-faculty')?.value?.trim();
      const customUni = document.getElementById('onb-custom-uni')?.value?.trim();
      if (facultyId === 'autre' && customUni) {
        university = customUni;
      }
      const level = levelSel?.value || 'L1';
      const prefLang = form.querySelector('input[name="language"]:checked')?.value || 'ht';
      const goalMin = Number(document.getElementById('onb-goal')?.value || 30);
      const reminderTime = document.getElementById('onb-reminder')?.value || '19:00';
      let whatsappPhone = null;
      try {
        whatsappPhone = normalizeWhatsAppPhone(document.getElementById('onb-whatsapp')?.value);
      } catch {
        step = 1;
        renderStep();
        toast(t('profile.whatsapp_invalid'), 'warning');
        setLoading(finishBtn, false);
        return;
      }
      const waToggle = document.getElementById('onb-notify-wa');
      const notifyWhatsapp = waToggle ? Boolean(waToggle.checked) : true;

      const profilePayload = {
        full_name: fullName,
        ...(university ? universityPatch(university, await uniListPromise) : { university: null, university_id: null }),
        faculty_id: facultyId,
        level,
        language: prefLang,
        daily_goal_minutes: goalMin,
        reminder_time: reminderTime,
        whatsapp_phone: whatsappPhone,
        notify_whatsapp: notifyWhatsapp,
        onboarded: true,
      };
      if (facultyId === 'autre' && customFac) {
        profilePayload.theme_config = {
          custom_faculty_name: customFac,
          custom_university_name: customUni || university,
        };
      }

      await updateProfile(profilePayload);

      await setLang(prefLang, { persistProfile: false });

      if (whatsappPhone && notifyWhatsapp) {
        try { await db.functions.invoke('whatsapp-gateway', { body: { action: 'send_welcome' } }); } catch { /* optionnel */ }
      }

      try { await db.rpc('pran_not_record_activity'); } catch { /* ignore */ }
      clearOnboardingPlanChoice(currentUserId);
      clearSignupPlanChoice();
      const chosenPaid = selectedPlan !== 'trial' ? plansList.find((p) => p.id === selectedPlan) : null;
      if (chosenPaid) {
        location.replace(appUrl(`pages/plans.html?checkout=${encodeURIComponent(chosenPaid.id)}&from=onboarding`));
      } else {
        location.replace(appUrl('pages/dashboard.html'));
      }
    } catch (err) {
      if (err?.message === 'redirect_login' || err?.message === 'banned') return;
      toast(err?.message || t('errors.generic'), 'error');
      setLoading(finishBtn, false);
    }
  });
})();
