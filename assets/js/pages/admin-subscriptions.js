/* =====================================================================
   PRAN NÒT - admin-subscriptions.js
   Gestion des abonnements et paiements PlopPlop dans l'espace admin.
   ===================================================================== */
import { initAdminPage } from './admin-common.js';
import { db } from '../../supabase.js';
import { getLang } from '../../i18n.js';
import { esc, icons, toast } from '../../utils.js';

let allSubs = [];

async function init() {
  await initAdminPage('subscriptions');
  const lang = getLang();
  if (lang === 'fr') {
    const h1 = document.querySelector('.admin-header h1');
    const subP = document.querySelector('.admin-header p');
    if (h1) h1.textContent = 'Gestion des Abonnements & Paiements';
    if (subP) subP.textContent = 'Plans 250 / 500 / 1000 GDS · Essai 7 jours · PlopPlop';
    const giftH2 = document.querySelector('#gift-plan-form')?.previousElementSibling;
    if (giftH2) giftH2.textContent = '🎁 Offrir un Plan Gratuit (Cadeau)';
    const giftBtn = document.getElementById('gift-submit-btn');
    if (giftBtn) giftBtn.textContent = 'Offrir le Plan';
    const searchEl = document.getElementById('sub-search');
    if (searchEl) searchEl.placeholder = 'Rechercher par email ou nom...';
  }
  await loadData();

  document.getElementById('sub-search')?.addEventListener('input', (e) => {
    renderSubsTable(e.target.value.trim().toLowerCase());
  });

  document.getElementById('gift-plan-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = document.getElementById('gift-email').value.trim().toLowerCase();
    const planId = document.getElementById('gift-plan').value;
    const days = parseInt(document.getElementById('gift-days').value, 10) || 30;
    const btn = document.getElementById('gift-submit-btn');
    if (!email) return;

    btn.disabled = true;
    try {
      const { data: profile, error: profErr } = await db
        .from('pran_not_profiles')
        .select('id, email')
        .ilike('email', email)
        .maybeSingle();

      if (profErr || !profile) {
        toast('Itilizatè sa a pa jwenn nan baz done a.', 'error');
        return;
      }

      const now = new Date();
      const end = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
      const { error: subErr } = await db
        .from('pran_not_subscriptions')
        .upsert(
          {
            user_id: profile.id,
            plan_id: planId,
            status: 'active',
            current_period_start: now.toISOString(),
            current_period_end: end.toISOString(),
            cancelled_at: null,
          },
          { onConflict: 'user_id' },
        );

      if (subErr) throw subErr;
      toast(`Plan ${planId} ofri gratis bay ${profile.email} pou ${days} jou!`, 'success');
      document.getElementById('gift-email').value = '';
      await loadData();
    } catch (err) {
      toast(err.message || 'Erreur', 'error');
    } finally {
      btn.disabled = false;
    }
  });
}

async function loadData() {
  const [subsRes, payRes] = await Promise.all([
    db
      .from('pran_not_subscriptions')
      .select('*, profile:pran_not_profiles(email, full_name), plan:pran_not_plans(name_ht, price_gds)')
      .order('updated_at', { ascending: false })
      .limit(200),
    db
      .from('pran_not_payments')
      .select('*, profile:pran_not_profiles(email, full_name)')
      .order('created_at', { ascending: false })
      .limit(100),
  ]);

  allSubs = subsRes.data || [];
  const payments = payRes.data || [];

  renderKPIs(allSubs, payments);
  renderSubsTable('');
  renderPaymentsTable(payments);
  icons(document.body);
}

function renderKPIs(subs, payments) {
  const active = subs.filter((s) => s.status === 'active').length;
  const trialing = subs.filter((s) => s.status === 'trialing').length;
  const revenue = payments
    .filter((p) => p.status === 'completed')
    .reduce((sum, p) => sum + (p.amount_gds || 0), 0);

  document.getElementById('admin-sub-kpis').innerHTML = `
    <div class="card" style="padding:var(--sp-4);">
      <div class="muted text-xs">Revni Total (PlopPlop)</div>
      <div style="font-size:1.6rem;font-weight:800;margin-top:4px;">${revenue.toLocaleString()} GDS</div>
    </div>
    <div class="card" style="padding:var(--sp-4);">
      <div class="muted text-xs">Abòne Aktif (Peye)</div>
      <div style="font-size:1.6rem;font-weight:800;margin-top:4px;color:var(--c-success);">${active}</div>
    </div>
    <div class="card" style="padding:var(--sp-4);">
      <div class="muted text-xs">Nan Peryòd Esè</div>
      <div style="font-size:1.6rem;font-weight:800;margin-top:4px;color:var(--c-accent);">${trialing}</div>
    </div>
    <div class="card" style="padding:var(--sp-4);">
      <div class="muted text-xs">Total Kont</div>
      <div style="font-size:1.6rem;font-weight:800;margin-top:4px;">${subs.length}</div>
    </div>
  `;
}

function renderSubsTable(query) {
  const el = document.getElementById('admin-subs-table');
  const rows = allSubs.filter((s) => {
    if (!query) return true;
    const email = (s.profile?.email || '').toLowerCase();
    const name = (s.profile?.full_name || '').toLowerCase();
    return email.includes(query) || name.includes(query);
  });

  if (!rows.length) {
    el.innerHTML = '<div class="muted text-sm">Pa gen rezilta.</div>';
    return;
  }

  el.innerHTML = `
    <table class="table" style="width:100%;border-collapse:collapse;">
      <thead>
        <tr style="text-align:left;border-bottom:1px solid var(--c-border);">
          <th style="padding:8px;">Itilizatè</th>
          <th style="padding:8px;">Plan</th>
          <th style="padding:8px;">Estati</th>
          <th style="padding:8px;">Fin / Esè</th>
          <th style="padding:8px;">Aksyon</th>
        </tr>
      </thead>
      <tbody>
        ${rows.map((s) => {
          const end = s.status === 'trialing' ? s.trial_ends_at : s.current_period_end;
          return `
            <tr style="border-bottom:1px solid var(--c-border);">
              <td style="padding:8px;">
                <div style="font-weight:600;">${esc(s.profile?.full_name || '—')}</div>
                <div class="muted text-xs">${esc(s.profile?.email || s.user_id)}</div>
              </td>
              <td style="padding:8px;">${esc(s.plan?.name_ht || s.plan_id || '—')} (${s.plan?.price_gds || 0} GDS)</td>
              <td style="padding:8px;"><span class="badge">${esc(s.status)}</span></td>
              <td style="padding:8px;" class="text-sm">${end ? new Date(end).toLocaleDateString() : '—'}</td>
              <td style="padding:8px;">
                <div style="display:flex;gap:6px;flex-wrap:wrap;">
                  <button class="btn btn-xs btn-secondary" data-action="activate" data-plan="starter" data-uid="${esc(s.user_id)}">250 GDS</button>
                  <button class="btn btn-xs btn-primary" data-action="activate" data-plan="pro" data-uid="${esc(s.user_id)}">500 GDS</button>
                  <button class="btn btn-xs btn-secondary" data-action="activate" data-plan="vip" data-uid="${esc(s.user_id)}">1000 GDS</button>
                  <button class="btn btn-xs btn-ghost" data-action="trial" data-uid="${esc(s.user_id)}">+7j Esè</button>
                </div>
              </td>
            </tr>
          `;
        }).join('')}
      </tbody>
    </table>
  `;

  el.querySelectorAll('button[data-action]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const uid = btn.dataset.uid;
      const action = btn.dataset.action;
      const now = new Date();

      if (action === 'activate') {
        const planId = btn.dataset.plan;
        const end = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
        const { error } = await db
          .from('pran_not_subscriptions')
          .update({
            plan_id: planId,
            status: 'active',
            current_period_start: now.toISOString(),
            current_period_end: end.toISOString(),
          })
          .eq('user_id', uid);
        if (error) return toast(error.message, 'error');
        toast(`Plan ${planId} aktive pou 30 jou`, 'success');
      } else if (action === 'trial') {
        const end = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
        const { error } = await db
          .from('pran_not_subscriptions')
          .update({
            plan_id: 'pro',
            status: 'trialing',
            trial_ends_at: end.toISOString(),
          })
          .eq('user_id', uid);
        if (error) return toast(error.message, 'error');
        toast('Esè 7 jou pwolonje', 'success');
      }
      await loadData();
    });
  });
}

function renderPaymentsTable(payments) {
  const el = document.getElementById('admin-payments-table');
  if (!payments.length) {
    el.innerHTML = '<div class="muted text-sm">Poko gen peman.</div>';
    return;
  }

  el.innerHTML = `
    <table class="table" style="width:100%;border-collapse:collapse;">
      <thead>
        <tr style="text-align:left;border-bottom:1px solid var(--c-border);">
          <th style="padding:8px;">Ref</th>
          <th style="padding:8px;">Itilizatè</th>
          <th style="padding:8px;">Plan</th>
          <th style="padding:8px;">Montan</th>
          <th style="padding:8px;">Estati</th>
          <th style="padding:8px;">Dat</th>
        </tr>
      </thead>
      <tbody>
        ${payments.map((p) => `
          <tr style="border-bottom:1px solid var(--c-border);">
            <td style="padding:8px;font-family:monospace;font-size:0.82rem;">${esc(p.provider_reference || p.id.slice(0, 8))}</td>
            <td style="padding:8px;">${esc(p.profile?.email || p.user_id)}</td>
            <td style="padding:8px;">${esc(p.plan_id)}</td>
            <td style="padding:8px;font-weight:700;">${p.amount_gds} GDS</td>
            <td style="padding:8px;"><span class="badge">${esc(p.status)}</span></td>
            <td style="padding:8px;">${new Date(p.created_at).toLocaleString()}</td>
          </tr>
        `).join('')}
      </tbody>
    </table>
  `;
}

init();
