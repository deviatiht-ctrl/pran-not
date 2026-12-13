/* =====================================================================
   PRAN NÒT - pages/admin-feedback.js
   Modération des avis et doléances : statistiques, filtres, réponse,
   publication sur la page d'accueil, suppression.
   ===================================================================== */
import '../supabase.js';
import { initAdminPage } from './admin-common.js';
import { t, formatDate } from '../i18n.js';
import {
  esc, icon, icons, debounce, emptyState, errorState, confirmDialog, promptDialog, toast, handleError, animateIn,
} from '../utils.js';

const db = window.db;
const CATEGORIES = ['general', 'notes', 'ai', 'flashcards', 'performance', 'design', 'bug', 'other'];
const COLUMNS = 'id, user_id, kind, rating, category, message, status, is_published, published_at, admin_reply, replied_at, author_name, author_faculty, created_at';

let rows = [];
const filters = { kind: 'all', q: '', rating: 'all', status: 'all' };

function starsHtml(value) {
  const n = Math.round(Number(value) || 0);
  return `<span class="stars" role="img" aria-label="${n}/5">${[1, 2, 3, 4, 5]
    .map((i) => icon('star', i <= n ? 'star-on' : 'star-off')).join('')}</span>`;
}

function isMissingTable(err) {
  return ['42P01', 'PGRST205', 'PGRST202'].includes(err?.code);
}

function bar(label, count, total) {
  const pct = total ? Math.round((count / total) * 100) : 0;
  return `<div class="rating-bar-row">
    <span>${label}</span>
    <div class="progress" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><span style="width:${pct}%"></span></div>
    <span>${count}</span>
  </div>`;
}

function renderStats() {
  const rated = rows.filter((r) => r.rating);
  const avg = rated.length ? rated.reduce((s, r) => s + r.rating, 0) / rated.length : 0;
  const reviews = rows.filter((r) => r.kind === 'review');
  const complaints = rows.filter((r) => r.kind === 'complaint');
  const openComplaints = complaints.filter((r) => r.status !== 'resolved');
  const published = rows.filter((r) => r.is_published);
  const fresh = rows.filter((r) => r.status === 'new').length;

  document.getElementById('fb-kpis').innerHTML = `
    <article class="card card-sm stat">
      <span class="stat-label">${icon('star')}<span>${esc(t('feedback.kpi_average'))}</span></span>
      <div class="row" style="gap:var(--sp-2);"><div class="stat-value">${rated.length ? avg.toFixed(1) : '—'}</div>${starsHtml(avg)}</div>
      <span class="stat-sub">${esc(t('feedback.kpi_based_on', { count: rated.length }))}</span>
    </article>
    <article class="card card-sm stat">
      <span class="stat-label">${icon('message-square-heart')}<span>${esc(t('feedback.kpi_reviews'))}</span></span>
      <div class="stat-value">${reviews.length}</div>
      <span class="stat-sub">${esc(t('feedback.kpi_new', { count: fresh }))}</span>
    </article>
    <article class="card card-sm stat">
      <span class="stat-label">${icon('megaphone')}<span>${esc(t('feedback.kpi_complaints_open'))}</span></span>
      <div class="stat-value" style="${openComplaints.length ? 'color:var(--c-error);' : ''}">${openComplaints.length}</div>
      <span class="stat-sub">${esc(t('feedback.kpi_total_complaints', { count: complaints.length }))}</span>
    </article>
    <article class="card card-sm stat">
      <span class="stat-label">${icon('globe')}<span>${esc(t('feedback.kpi_published'))}</span></span>
      <div class="stat-value">${published.length}</div>
      <span class="stat-sub">${esc(t('feedback.kpi_on_site'))}</span>
    </article>`;

  document.getElementById('fb-distribution').innerHTML = [5, 4, 3, 2, 1]
    .map((n) => bar(`${n} ${icon('star')}`, rated.filter((r) => r.rating === n).length, rated.length)).join('');

  document.getElementById('fb-categories').innerHTML = CATEGORIES
    .map((c) => ({ c, n: rows.filter((r) => r.category === c).length }))
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n)
    .map((x) => bar(esc(t(`feedback.categories.${x.c}`)), x.n, rows.length))
    .join('') || `<p class="muted text-sm mb-0">${esc(t('feedback.none_found'))}</p>`;

  ['all', 'review', 'complaint'].forEach((k) => {
    const el = document.querySelector(`[data-count="${k}"]`);
    if (el) el.textContent = k === 'all' ? rows.length : rows.filter((r) => r.kind === k).length;
  });
  icons(document.getElementById('main'));
}

function filtered() {
  const q = filters.q.toLowerCase();
  return rows.filter((r) => {
    if (filters.kind !== 'all' && r.kind !== filters.kind) return false;
    if (filters.rating !== 'all' && r.rating !== Number(filters.rating)) return false;
    if (filters.status === 'published' && !r.is_published) return false;
    if (!['all', 'published'].includes(filters.status) && r.status !== filters.status) return false;
    if (q && ![r.message, r.author_name, r.author_faculty, r.admin_reply].some((v) => String(v || '').toLowerCase().includes(q))) return false;
    return true;
  });
}

function cardHtml(r) {
  const isReview = r.kind === 'review';
  const statusMap = { new: 'badge-warning', read: 'badge-info', resolved: 'badge-success' };
  const name = r.author_name || t('feedback.anonymous');
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join('').toUpperCase();
  return `
    <article class="card review-card ${isReview ? '' : 'is-complaint'} ${r.is_published ? 'is-published' : ''}" data-id="${esc(r.id)}">
      <div class="review-card-head" style="flex-wrap:wrap;">
        <span class="avatar">${esc(initials || '?')}</span>
        <div class="flex-1" style="min-width:160px;">
          <strong class="font-display">${esc(name)}</strong>
          <div class="text-xs muted">${esc([r.author_faculty, formatDate(r.created_at, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })].filter(Boolean).join(' · '))}</div>
        </div>
        ${r.rating ? starsHtml(r.rating) : ''}
      </div>
      <div class="row-wrap" style="gap:var(--sp-2);">
        <span class="badge ${isReview ? 'badge-accent' : 'badge-error'}">${icon(isReview ? 'star' : 'megaphone')}${esc(t(isReview ? 'feedback.type_review' : 'feedback.type_complaint'))}</span>
        <span class="badge badge-outline">${esc(t(`feedback.categories.${r.category}`))}</span>
        <span class="badge ${statusMap[r.status] || 'badge-outline'}">${esc(t(`feedback.status_${r.status}`))}</span>
        ${r.is_published ? `<span class="badge badge-success">${icon('globe')}${esc(t('feedback.published'))}</span>` : ''}
      </div>
      <p class="review-card-quote">${esc(r.message)}</p>
      ${r.admin_reply ? `<div class="review-card-reply"><strong>${icon('message-circle-reply')}${esc(t('feedback.team_reply'))}</strong>${esc(r.admin_reply)}</div>` : ''}
      <div class="row-wrap" style="gap:var(--sp-2);">
        ${isReview ? `<button type="button" class="btn btn-sm ${r.is_published ? 'btn-secondary' : 'btn-primary'}" data-act="publish">${icon(r.is_published ? 'eye-off' : 'globe')}<span>${esc(t(r.is_published ? 'feedback.unpublish' : 'feedback.publish'))}</span></button>` : ''}
        ${r.status === 'new' ? `<button type="button" class="btn btn-sm btn-secondary" data-act="read">${icon('check')}<span>${esc(t('feedback.mark_read'))}</span></button>` : ''}
        ${r.status !== 'resolved'
          ? `<button type="button" class="btn btn-sm btn-secondary" data-act="resolved">${icon('check-circle-2')}<span>${esc(t('feedback.mark_resolved'))}</span></button>`
          : `<button type="button" class="btn btn-sm btn-ghost" data-act="reopen">${icon('rotate-ccw')}<span>${esc(t('feedback.reopen'))}</span></button>`}
        <button type="button" class="btn btn-sm btn-secondary" data-act="reply">${icon('reply')}<span>${esc(t(r.admin_reply ? 'feedback.edit_reply' : 'feedback.reply'))}</span></button>
        <button type="button" class="btn btn-sm btn-ghost" data-act="delete" style="color:var(--c-error);margin-left:auto;">${icon('trash-2')}<span>${esc(t('common.delete'))}</span></button>
      </div>
    </article>`;
}

function renderList() {
  const box = document.getElementById('fb-list');
  const list = filtered();
  box.innerHTML = list.length
    ? list.map(cardHtml).join('')
    : emptyState({ icon: 'message-square-heart', title: t('feedback.none_found'), text: t('feedback.none_text') });
  icons(box);
}

async function load() {
  const box = document.getElementById('fb-list');
  const setup = document.getElementById('fb-setup-alert');
  setup.innerHTML = '';
  const { data, error } = await db.from('pran_not_feedback').select(COLUMNS).order('created_at', { ascending: false }).limit(2000);
  if (error) {
    if (isMissingTable(error)) {
      setup.innerHTML = `<div class="alert alert-warning mb-6" role="alert">${icon('database')}<div>${esc(t('feedback.sql_missing'))}</div></div>`;
      icons(setup);
    }
    box.innerHTML = errorState(error.message, load);
    icons(box);
    return;
  }
  rows = data || [];
  renderStats();
  renderList();
  animateIn('#fb-kpis .card');
}

async function update(id, patch, successKey) {
  const { data, error } = await db.from('pran_not_feedback').update(patch).eq('id', id).select(COLUMNS).single();
  if (error) { handleError(error); return; }
  rows = rows.map((r) => (r.id === id ? data : r));
  renderStats();
  renderList();
  if (successKey) toast(t(successKey), 'success');
}

async function onAction(id, act) {
  const row = rows.find((r) => r.id === id);
  if (!row) return;
  if (act === 'publish') {
    const pub = !row.is_published;
    await update(id, { is_published: pub, status: row.status === 'new' ? 'read' : row.status }, pub ? 'feedback.published_toast' : 'feedback.unpublished_toast');
  } else if (act === 'read' || act === 'resolved') {
    await update(id, { status: act });
  } else if (act === 'reopen') {
    await update(id, { status: 'read' });
  } else if (act === 'reply') {
    const value = await promptDialog({
      title: t(row.admin_reply ? 'feedback.edit_reply' : 'feedback.reply'),
      label: t('feedback.reply_label'),
      value: row.admin_reply || '',
      multiline: true,
      maxLength: 2000,
    });
    if (value === null) return;
    const patch = { admin_reply: value || null };
    if (value && row.status === 'new') patch.status = 'read';
    await update(id, patch);
  } else if (act === 'delete') {
    const ok = await confirmDialog({ title: t('feedback.delete_confirm'), message: row.message.slice(0, 160), confirmLabel: t('common.delete'), danger: true });
    if (!ok) return;
    const { error } = await db.from('pran_not_feedback').delete().eq('id', id);
    if (error) { handleError(error); return; }
    rows = rows.filter((r) => r.id !== id);
    renderStats();
    renderList();
  }
}

(async () => {
  await initAdminPage('feedback');

  document.getElementById('fb-tabs').addEventListener('click', (e) => {
    const tab = e.target.closest('[data-kind]');
    if (!tab) return;
    filters.kind = tab.dataset.kind;
    document.querySelectorAll('#fb-tabs [data-kind]').forEach((b) => b.setAttribute('aria-selected', String(b === tab)));
    renderList();
  });
  document.getElementById('fb-search').addEventListener('input', debounce((e) => { filters.q = e.target.value.trim(); renderList(); }, 200));
  document.getElementById('fb-rating').addEventListener('change', (e) => { filters.rating = e.target.value; renderList(); });
  document.getElementById('fb-status').addEventListener('change', (e) => { filters.status = e.target.value; renderList(); });
  document.getElementById('fb-refresh').addEventListener('click', load);
  document.getElementById('fb-list').addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    const card = e.target.closest('[data-id]');
    if (b && card) onAction(card.dataset.id, b.dataset.act);
  });

  await load();
})();
