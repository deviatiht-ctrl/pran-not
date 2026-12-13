/* =====================================================================
   PRAN NÒT - pages/admin-universities.js
   Admin : lis ofisyèl inivèsite yo + rasanble non etidyan yo te ekri.
   ===================================================================== */
import '../supabase.js';
import { initAdminPage } from './admin-common.js';
import { t } from '../i18n.js';
import { icons, icon, esc, toast, handleError, setLoading, openModal, emptyState, errorState } from '../utils.js';

const db = window.db;
let universities = [];
let counts = {};

function isMissing(err) {
  return ['42P01', 'PGRST205', 'PGRST202', '42883'].includes(err?.code);
}

function options(selected = '') {
  return `<option value="">${esc(t('universities.assign_to'))}</option>${universities.filter((u) => u.is_active)
    .map((u) => `<option value="${esc(u.id)}" ${u.id === selected ? 'selected' : ''}>${esc(u.short_name)} — ${esc(u.name)}</option>`).join('')}`;
}

async function loadUnmatched() {
  const box = document.getElementById('un-unmatched');
  try {
    const { data, error } = await db.rpc('pran_not_admin_unmatched_universities');
    if (error) throw error;
    const rows = data || [];
    if (!rows.length) { box.innerHTML = emptyState({ icon: 'check-circle-2', title: t('universities.none_unmatched') }); icons(box); return; }
    box.innerHTML = `<div class="table-wrap"><table class="table"><tbody>${rows.map((r, i) => `
      <tr>
        <td><strong>${esc(r.raw)}</strong></td>
        <td class="text-sm muted" style="white-space:nowrap">${r.count} ${esc(t('universities.students'))}</td>
        <td style="min-width:220px"><select class="select" data-raw-idx="${i}" aria-label="${esc(t('universities.assign_to'))}">${options()}</select></td>
        <td><button type="button" class="btn btn-sm btn-primary" data-assign="${i}">${icon('merge')}<span>${esc(t('universities.assign'))}</span></button></td>
      </tr>`).join('')}</tbody></table></div>`;
    icons(box);
    box.querySelectorAll('[data-assign]').forEach((b) => b.addEventListener('click', async () => {
      const i = Number(b.dataset.assign);
      const uni = box.querySelector(`[data-raw-idx="${i}"]`).value;
      if (!uni) return;
      setLoading(b, true);
      const { data: n, error: err } = await db.rpc('pran_not_admin_assign_university', { p_raw: rows[i].raw, p_university: uni });
      if (err) { setLoading(b, false); handleError(err); return; }
      toast(t('universities.assigned', { count: n }), 'success');
      await refresh();
    }));
  } catch (err) {
    if (isMissing(err)) { setupAlert(); box.innerHTML = ''; return; }
    box.innerHTML = errorState(err.message, loadUnmatched);
  }
}

function renderTable() {
  const table = document.getElementById('un-table');
  table.innerHTML = `
    <thead><tr><th>${esc(t('universities.short_name'))}</th><th>${esc(t('universities.name'))}</th><th>${esc(t('universities.city'))}</th>
      <th>${esc(t('universities.students'))}</th><th>${esc(t('universities.active'))}</th><th></th></tr></thead>
    <tbody>${universities.map((u) => `
      <tr>
        <td><strong>${esc(u.short_name)}</strong><div class="text-xs muted">${esc(u.id)}</div></td>
        <td>${esc(u.name)}</td>
        <td>${esc(u.city || '—')}</td>
        <td>${counts[u.id] ?? 0}</td>
        <td>${u.is_active ? `<span class="badge badge-success">${icon('check')}</span>` : '<span class="badge badge-outline">—</span>'}</td>
        <td><button type="button" class="btn-icon" data-edit="${esc(u.id)}" aria-label="${esc(t('common.edit'))}">${icon('pencil')}</button></td>
      </tr>`).join('')}</tbody>`;
  icons(table);
  table.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => editUniversity(universities.find((u) => u.id === b.dataset.edit))));
}

function editUniversity(u = null) {
  const m = openModal({
    title: u ? u.short_name : t('universities.add'),
    body: `
      ${u ? '' : `<div class="field"><label for="ue-id">${esc(t('universities.id'))}</label><input class="input" id="ue-id" maxlength="40" pattern="[a-z0-9_]{2,40}"></div>`}
      <div class="field"><label for="ue-short">${esc(t('universities.short_name'))}</label><input class="input" id="ue-short" maxlength="40" value="${esc(u?.short_name || '')}"></div>
      <div class="field"><label for="ue-name">${esc(t('universities.name'))}</label><input class="input" id="ue-name" maxlength="160" value="${esc(u?.name || '')}"></div>
      <div class="field"><label for="ue-city">${esc(t('universities.city'))}</label><input class="input" id="ue-city" maxlength="80" value="${esc(u?.city || '')}"></div>
      <label class="switch"><input type="checkbox" id="ue-active" ${!u || u.is_active ? 'checked' : ''}><span class="switch-track"></span><span>${esc(t('universities.active'))}</span></label>`,
    footer: `<button type="button" class="btn btn-secondary" data-close>${esc(t('common.cancel'))}</button><button type="button" class="btn btn-primary" id="ue-ok">${esc(t('common.save'))}</button>`,
  });
  m.el.querySelector('#ue-ok').addEventListener('click', async (e) => {
    const row = {
      short_name: m.el.querySelector('#ue-short').value.trim(),
      name: m.el.querySelector('#ue-name').value.trim(),
      city: m.el.querySelector('#ue-city').value.trim() || null,
      is_active: m.el.querySelector('#ue-active').checked,
    };
    if (row.short_name.length < 2 || row.name.length < 2) { toast(t('errors.required'), 'warning'); return; }
    setLoading(e.currentTarget, true);
    let error;
    if (u) ({ error } = await db.from('pran_not_universities').update({ ...row, updated_at: new Date().toISOString() }).eq('id', u.id));
    else {
      const id = m.el.querySelector('#ue-id').value.trim().toLowerCase();
      if (!/^[a-z0-9_]{2,40}$/.test(id)) { setLoading(e.currentTarget, false); toast(t('universities.id'), 'warning'); return; }
      const aliases = [...new Set([row.short_name, row.name].map((x) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '')))];
      ({ error } = await db.from('pran_not_universities').insert({ id, ...row, aliases, position: 100 + universities.length }));
    }
    if (error) { setLoading(e.currentTarget, false); handleError(error); return; }
    toast(t('universities.saved'), 'success');
    m.close();
    await refresh();
  });
}

function setupAlert() {
  const box = document.getElementById('un-setup');
  box.innerHTML = `<div class="alert alert-warning mb-6">${icon('database')}<div>${esc(t('network.setup_sql'))}</div></div>`;
  icons(box);
}

async function refresh() {
  try {
    const [{ data, error }, { data: ov }] = await Promise.all([
      db.from('pran_not_universities').select('*').order('position'),
      db.rpc('pran_not_network_overview'),
    ]);
    if (error) throw error;
    universities = data || [];
    counts = Object.fromEntries((ov?.universities || []).map((u) => [u.id, u.students]));
    renderTable();
  } catch (err) {
    if (isMissing(err)) { setupAlert(); return; }
    document.getElementById('un-table').innerHTML = `<tbody><tr><td>${errorState(err.message, refresh)}</td></tr></tbody>`;
  }
  await loadUnmatched();
}

(async () => {
  await initAdminPage('universities');
  document.getElementById('un-add').addEventListener('click', () => editUniversity());
  await refresh();
})();
