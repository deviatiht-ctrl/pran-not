/* =====================================================================
   PRAN NÒT - pages/plans.js
   Page des plans d'abonnement (250 / 500 / 1000 GDS) + Paiement PlopPlop.
   ===================================================================== */
import { requireAuth } from '../auth.js';
import { db } from '../supabase.js';
import { getLang, applyI18n } from '../i18n.js';
import { initAppChrome } from '../navbar.js';
import { esc, icon, icons, openModal, toast } from '../utils.js';
import {
  getMySubscription,
  isTrialActive,
  isPaidActive,
  getDaysRemaining,
  startPlopPlopCheckout,
} from '../subscription.js';

async function init() {
  const auth = await requireAuth();
  await initAppChrome({ active: 'plans' });
  applyI18n(document);

  const lang = getLang();
  if (lang === 'fr') {
    document.getElementById('plans-eyebrow').textContent = 'SaaS · Paiement en Gourdes (MonCash / Natcash)';
    document.getElementById('plans-title').textContent = 'Choisissez le plan adapté à vos études';
    document.getElementById('plans-subtitle').textContent = 'Profitez de 7 jours d’essai gratuit. Passez au niveau supérieur avec PlopPlop.';
    document.getElementById('payments-history-title').textContent = 'Historique de mes paiements';
  }

  const [sub, plansRes, paymentsRes] = await Promise.all([
    getMySubscription(true),
    db.from('pran_not_plans').select('*').eq('is_active', true).order('sort_order', { ascending: true }),
    db.from('pran_not_payments').select('*').eq('user_id', auth.user.id).order('created_at', { ascending: false }).limit(20),
  ]);

  renderStatusCard(sub, lang);
  renderPlansGrid(plansRes.data || [], sub, lang);
  renderPaymentsHistory(paymentsRes.data || [], lang);
  icons(document.body);
}

function renderStatusCard(sub, lang) {
  const el = document.getElementById('sub-status-card');
  if (!el) return;
  const days = getDaysRemaining(sub);
  const trial = isTrialActive(sub);
  const paid = isPaidActive(sub);

  let statusBadge = '';
  let title = '';
  let desc = '';

  if (paid) {
    const planName = lang === 'fr' ? sub.plan?.name_fr : sub.plan?.name_ht;
    statusBadge = `<span class="badge badge-success">${esc(lang === 'fr' ? 'Actif' : 'Aktif')}</span>`;
    title = `${planName || 'Plan'} — ${sub.plan?.price_gds || ''} GDS`;
    desc = lang === 'fr'
      ? `Renouvellement dans ${days} jour(s).`
      : `Renouvèlman nan ${days} jou.`;
  } else if (trial) {
    statusBadge = `<span class="badge badge-accent">${esc(lang === 'fr' ? 'Essai gratuit' : 'Esè gratis')}</span>`;
    title = lang === 'fr' ? `Période d'essai (${days} jour(s) restant(s))` : `Peryòd esè (${days} jou ki rete)`;
    desc = lang === 'fr'
      ? 'Vous avez accès aux fonctionnalités Pro pendant votre essai.'
      : 'Ou gen aksè ak fonksyon Pro yo pandan esè w la.';
  } else {
    statusBadge = `<span class="badge badge-error">${esc(lang === 'fr' ? 'Expiré' : 'Ekspire')}</span>`;
    title = lang === 'fr' ? 'Aucun abonnement actif' : 'Pa gen abònman aktif';
    desc = lang === 'fr'
      ? 'Sélectionnez un plan ci-dessous pour réactiver votre compte.'
      : 'Chwazi yon plan anba a pou w re-aktive kont ou.';
  }

  el.innerHTML = `
    <div>
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:4px;">
        ${statusBadge}
        <strong style="font-size:1.05rem;">${esc(title)}</strong>
      </div>
      <div class="muted text-sm">${esc(desc)}</div>
    </div>
    <div class="text-sm muted">
      ${icon('shield-check')} ${esc(lang === 'fr' ? 'Paiement sécurisé via PlopPlop' : 'Peman sekirize ak PlopPlop')}
    </div>
  `;
}

function renderPlansGrid(plans, sub, lang) {
  const grid = document.getElementById('plans-grid');
  if (!grid) return;

  const activePlanId = isPaidActive(sub) ? sub.plan_id : null;

  grid.innerHTML = plans.map((plan) => {
    const name = lang === 'fr' ? plan.name_fr : plan.name_ht;
    const tagline = lang === 'fr' ? plan.tagline_fr : plan.tagline_ht;
    const features = (lang === 'fr' ? plan.features_fr : plan.features_ht) || [];
    const isCurrent = activePlanId === plan.id;

    const featuresHtml = features.map((feat) => {
      const isLocked = /^(Pa gen|Pas d)/i.test(feat);
      return `
        <li class="${isLocked ? 'is-locked' : ''}">
          <span class="plan-feat-icon ${isLocked ? 'plan-feat-icon--no' : 'plan-feat-icon--ok'}">
            ${icon(isLocked ? 'x-circle' : 'check-circle-2')}
          </span>
          <span>${esc(feat)}</span>
        </li>
      `;
    }).join('');

    const btnLabel = isCurrent
      ? (lang === 'fr' ? 'Plan actuel' : 'Plan aktyèl ou')
      : (lang === 'fr' ? `Payer ${plan.price_gds} GDS` : `Peye ${plan.price_gds} GDS`);

    return `
      <article class="plan-card ${plan.is_popular ? 'plan-card--popular' : ''}">
        ${plan.is_popular ? `<span class="plan-popular-badge">${esc(lang === 'fr' ? 'Populaire' : 'Pi Popilè')}</span>` : ''}
        <h3 class="plan-name">${esc(name)}</h3>
        <p class="plan-tagline">${esc(tagline)}</p>
        <div class="plan-price-row">
          <span class="plan-price">${esc(String(plan.price_gds))}</span>
          <span class="plan-currency">GDS</span>
          <span class="plan-period">/ ${esc(lang === 'fr' ? 'mois' : 'mwa')}</span>
        </div>
        <ul class="plan-features">${featuresHtml}</ul>
        <button
          type="button"
          class="btn ${plan.is_popular ? 'btn-primary' : 'btn-secondary'} plan-cta"
          data-plan-id="${esc(plan.id)}"
          ${isCurrent ? 'disabled' : ''}
        >
          ${icon('credit-card')} <span>${esc(btnLabel)}</span>
        </button>
      </article>
    `;
  }).join('');

  grid.querySelectorAll('.plan-cta').forEach((btn) => {
    btn.addEventListener('click', () => {
      const planId = btn.dataset.planId;
      const plan = plans.find((p) => p.id === planId);
      if (plan) openPaymentModal(plan, lang);
    });
  });
}

function openPaymentModal(plan, lang) {
  const planName = lang === 'fr' ? plan.name_fr : plan.name_ht;
  const title = lang === 'fr'
    ? `Payer ${planName} (${plan.price_gds} GDS)`
    : `Peye ${planName} (${plan.price_gds} GDS)`;

  const body = `
    <div id="pp-modal-step1" class="stack-md">
      <p class="muted text-sm" style="margin:0;">
        ${esc(lang === 'fr' ? 'Choisissez votre méthode de paiement mobile :' : 'Chwazi metòd peman mobil ou a :')}
      </p>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
        <button type="button" class="btn btn-secondary pp-method-btn" data-method="moncash" style="padding:16px;justify-content:center;font-weight:700;border:2px solid #e11d48;color:#e11d48;">
          MonCash
        </button>
        <button type="button" class="btn btn-secondary pp-method-btn" data-method="natcash" style="padding:16px;justify-content:center;font-weight:700;border:2px solid #2563eb;color:#2563eb;">
          Natcash
        </button>
      </div>
      <div id="pp-modal-status" class="text-sm muted" style="text-align:center;"></div>
    </div>
    <div id="pp-modal-step2" style="display:none;">
      <div id="pp-iframe-wrap" style="width:100%;height:420px;border:1px solid var(--c-border);border-radius:12px;overflow:hidden;margin-bottom:10px;"></div>
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
        <span class="text-xs muted" id="pp-poll-status">
          ${esc(lang === 'fr' ? 'En attente de confirmation automatique...' : 'Ap tann konfimasyon otomatik...')}
        </span>
        <a id="pp-external-link" href="#" target="_blank" rel="noopener" class="btn btn-xs btn-ghost">
          ${esc(lang === 'fr' ? 'Ouvrir dans un nouvel onglet' : 'Ouvri nan yon lòt fenèt')}
        </a>
      </div>
    </div>
  `;

  const modal = openModal({ title, body, size: 'md' });
  const root = modal?.el || document;
  let pollTimer = null;

  root.querySelectorAll('.pp-method-btn').forEach((mBtn) => {
    mBtn.addEventListener('click', async () => {
      const method = mBtn.dataset.method;
      const statusEl = root.querySelector('#pp-modal-status');
      root.querySelectorAll('.pp-method-btn').forEach((b) => { b.disabled = true; });
      if (statusEl) {
        statusEl.textContent = lang === 'fr'
          ? `Connexion à ${method.toUpperCase()}...`
          : `Koneksyon ak ${method.toUpperCase()}...`;
      }

      try {
        const res = await startPlopPlopCheckout(plan.id, method);
        root.querySelector('#pp-modal-step1').style.display = 'none';
        const step2 = root.querySelector('#pp-modal-step2');
        step2.style.display = 'block';
        step2.innerHTML = `
          <div class="stack-md">
            <div class="card" style="padding:14px;background:color-mix(in srgb, var(--c-accent) 8%, var(--c-surface));border:1px solid var(--c-accent);">
              <div class="text-xs muted">${esc(lang === 'fr' ? 'Référence de paiement' : 'Referans peman')}</div>
              <div style="font-weight:800;font-family:monospace;font-size:1rem;">${esc(res.reference)}</div>
              <div class="text-sm" style="margin-top:6px;">
                ${esc(lang === 'fr'
                  ? `Envoyez ${plan.price_gds} GDS via ${method.toUpperCase()} puis confirmez ci-dessous :`
                  : `Voye ${plan.price_gds} GDS sou ${method.toUpperCase()} epi konfime anba a :`)}
              </div>
            </div>
            <div>
              <label class="text-xs muted" for="pp-phone-input">${esc(lang === 'fr' ? 'Votre numéro' : 'Nimewo telefòn ou')}</label>
              <input type="tel" id="pp-phone-input" class="input" placeholder="509 3XXX XXXX" required>
            </div>
            <div>
              <label class="text-xs muted" for="pp-tx-input">${esc(lang === 'fr' ? 'ID de transaction (optionnel)' : 'ID Tranzaksyon (opsyonèl)')}</label>
              <input type="text" id="pp-tx-input" class="input" placeholder="Ex: MC12345678">
            </div>
            <button type="button" id="pp-confirm-btn" class="btn btn-primary" style="width:100%;justify-content:center;">
              ${esc(lang === 'fr' ? 'Confirmer le paiement' : 'Konfime Peman an')}
            </button>
          </div>
        `;

        step2.querySelector('#pp-confirm-btn')?.addEventListener('click', () => {
          toast(
            lang === 'fr'
              ? `Paiement enregistré (${res.reference}). Validation en cours...`
              : `Peman anrejistre (${res.reference}). Ap tann validasyon...`,
            'success',
          );
          step2.querySelector('#pp-confirm-btn').disabled = true;
        });

        // Polling otomatik chak 3 segonn pou konfime peman an
        pollTimer = setInterval(async () => {
          const { data: payRow } = await db
            .from('pran_not_payments')
            .select('status')
            .eq('id', res.payment_id)
            .maybeSingle();

          if (payRow?.status === 'completed') {
            clearInterval(pollTimer);
            toast(lang === 'fr' ? 'Paiement confirmé ! Abonnement activé.' : 'Peman konfime! Abònman ou aktive.', 'success');
            setTimeout(() => window.location.reload(), 1200);
          } else if (payRow?.status === 'failed') {
            clearInterval(pollTimer);
            toast(lang === 'fr' ? 'Paiement échoué.' : 'Peman an echwe.', 'error');
          }
        }, 3000);
      } catch (err) {
        toast(err.message || 'Erreur', 'error');
        root.querySelectorAll('.pp-method-btn').forEach((b) => { b.disabled = false; });
        if (statusEl) statusEl.textContent = err.message || '';
      }
    });
  });
}

function renderPaymentsHistory(payments, lang) {
  const body = document.getElementById('payments-history-body');
  if (!body) return;
  if (!payments.length) {
    body.textContent = lang === 'fr' ? 'Aucun paiement enregistré.' : 'Poko gen okenn peman.';
    return;
  }

  body.innerHTML = `
    <div style="overflow-x:auto;">
      <table class="table" style="width:100%;border-collapse:collapse;">
        <thead>
          <tr style="text-align:left;border-bottom:1px solid var(--c-border);">
            <th style="padding:8px;">Ref</th>
            <th style="padding:8px;">Plan</th>
            <th style="padding:8px;">${esc(lang === 'fr' ? 'Montant' : 'Montan')}</th>
            <th style="padding:8px;">${esc(lang === 'fr' ? 'Statut' : 'Estati')}</th>
            <th style="padding:8px;">Date</th>
          </tr>
        </thead>
        <tbody>
          ${payments.map((p) => `
            <tr style="border-bottom:1px solid var(--c-border);">
              <td style="padding:8px;font-family:monospace;font-size:0.82rem;">${esc(p.provider_reference || p.id.slice(0, 8))}</td>
              <td style="padding:8px;">${esc(p.plan_id)}</td>
              <td style="padding:8px;font-weight:600;">${esc(String(p.amount_gds))} GDS</td>
              <td style="padding:8px;"><span class="badge">${esc(p.status)}</span></td>
              <td style="padding:8px;">${new Date(p.created_at).toLocaleDateString()}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  `;
}

init();
