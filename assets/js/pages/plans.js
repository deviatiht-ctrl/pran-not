/* =====================================================================
   PRAN NÒT - pages/plans.js
   Page des plans d'abonnement (250 / 500 / 1000 GDS) + Paiement PlopPlop.
   ===================================================================== */
import { requireAuth } from '../auth.js';
import { db } from '../supabase.js';
import { getLang, applyI18n } from '../i18n.js';
import { initAppChrome } from '../navbar.js';
import { esc, icon, icons, toast } from '../utils.js';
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
    btn.addEventListener('click', async () => {
      const planId = btn.dataset.planId;
      btn.disabled = true;
      const origHtml = btn.innerHTML;
      btn.innerHTML = `<span>${esc(lang === 'fr' ? 'Connexion PlopPlop...' : 'Koneksyon PlopPlop...')}</span>`;
      try {
        const res = await startPlopPlopCheckout(planId);
        if (res.checkout_url) {
          window.location.href = res.checkout_url;
          return;
        }
        toast(
          lang === 'fr'
            ? `Demande créée (Réf: ${res.reference}). ${res.gateway_warning || 'Finalisez le paiement via PlopPlop.'}`
            : `Demann kreye (Ref: ${res.reference}). ${res.gateway_warning || 'Fini peman an sou PlopPlop.'}`,
          'info',
        );
      } catch (err) {
        toast(err.message || 'Erreur', 'error');
      } finally {
        btn.disabled = false;
        btn.innerHTML = origHtml;
        icons(btn);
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
