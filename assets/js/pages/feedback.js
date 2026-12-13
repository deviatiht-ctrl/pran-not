/* =====================================================================
   PRAN NÒT - pages/feedback.js
   Avis (note en étoiles) et doléances des étudiants sur l'application.
   ===================================================================== */
import '../supabase.js';
import { requireAuth } from '../auth.js';
import { initAppChrome } from '../navbar.js';
import { t, formatDate } from '../i18n.js';
import {
  icons, icon, esc, toast, handleError, setLoading, pageEnter, animateIn, emptyState, errorState, confirmDialog,
} from '../utils.js';

const db = window.db;
const CATEGORIES = ['general', 'notes', 'ai', 'flashcards', 'performance', 'design', 'bug', 'other'];
const MAX_LEN = 2000;

let kind = 'review';
let rating = 0;
let mine = [];
let me = null;

export function starsHtml(value, cls = '') {
  const n = Math.round(Number(value) || 0);
  return `<span class="stars ${cls}" role="img" aria-label="${n}/5">${[1, 2, 3, 4, 5]
    .map((i) => icon('star', i <= n ? 'star-on' : 'star-off')).join('')}</span>`;
}

function isMissingTable(err) {
  return ['42P01', 'PGRST205', 'PGRST202'].includes(err?.code);
}

function statusBadge(row) {
  const map = { new: 'badge-outline', read: 'badge-info', resolved: 'badge-success' };
  return `<span class="badge ${map[row.status] || 'badge-outline'}">${esc(t(`feedback.status_${row.status}`))}</span>`;
}

function renderStars() {
  const box = document.getElementById('fb-stars');
  const labels = t('feedback.stars');
  box.innerHTML = `${[1, 2, 3, 4, 5].map((i) => `
    <button type="button" role="radio" data-value="${i}" aria-checked="${i === rating}"
      aria-label="${i}/5 — ${esc(labels[i] || '')}" tabindex="${(rating ? i === rating : i === 1) ? 0 : -1}"
      class="${i <= rating ? 'is-on' : ''}">${icon('star')}</button>`).join('')}
    <span class="star-input-label" aria-live="polite">${esc(rating ? labels[rating] : t('feedback.rating_hint'))}</span>`;
  icons(box);
}

function setRating(value, focus = false) {
  rating = value;
  renderStars();
  document.getElementById('fb-error').textContent = '';
  if (focus) document.querySelector(`#fb-stars [data-value="${value || 1}"]`)?.focus();
}

function previewStars(value) {
  document.querySelectorAll('#fb-stars [data-value]').forEach((b) => {
    b.classList.toggle('is-on', Number(b.dataset.value) <= value);
  });
}

function setKind(value) {
  kind = value;
  const msg = document.getElementById('fb-message');
  msg.placeholder = t(kind === 'review' ? 'feedback.message_ph_review' : 'feedback.message_ph_complaint');
  document.getElementById('fb-rating-optional').hidden = kind === 'review';
  document.getElementById('fb-publish-note').hidden = kind !== 'review';
  const cat = document.getElementById('fb-category');
  if (kind === 'complaint' && cat.value === 'general') cat.value = 'bug';
  if (kind === 'review' && cat.value === 'bug') cat.value = 'general';
}

function renderMine() {
  const box = document.getElementById('fb-mine');
  if (!mine.length) {
    box.innerHTML = emptyState({ icon: 'message-square-heart', title: t('feedback.mine_empty'), text: t('feedback.mine_empty_text') });
    icons(box);
    return;
  }
  box.innerHTML = mine.map((r) => `
    <article class="card card-sm review-card ${r.kind === 'complaint' ? 'is-complaint' : ''} ${r.is_published ? 'is-published' : ''}" data-id="${esc(r.id)}">
      <div class="row-between" style="flex-wrap:wrap;">
        <span class="badge ${r.kind === 'complaint' ? 'badge-error' : 'badge-accent'}">${icon(r.kind === 'complaint' ? 'megaphone' : 'star')}${esc(t(r.kind === 'complaint' ? 'feedback.type_complaint' : 'feedback.type_review'))}</span>
        ${r.rating ? starsHtml(r.rating) : ''}
      </div>
      <p class="review-card-quote">${esc(r.message)}</p>
      <div class="row-wrap text-xs muted" style="gap:var(--sp-2);">
        <span>${esc(formatDate(r.created_at))}</span><span>·</span><span>${esc(t(`feedback.categories.${r.category}`))}</span>
        ${statusBadge(r)}
        ${r.is_published ? `<span class="badge badge-success">${icon('globe')}${esc(t('feedback.published'))}</span>` : ''}
      </div>
      ${r.admin_reply ? `<div class="review-card-reply"><strong>${icon('message-circle-reply')}${esc(t('feedback.team_reply'))}</strong>${esc(r.admin_reply)}</div>` : ''}
      ${!r.is_published ? `<div><button type="button" class="btn btn-sm btn-ghost" data-delete="${esc(r.id)}" style="color:var(--c-error);">${icon('trash-2')}<span>${esc(t('common.delete'))}</span></button></div>` : ''}
    </article>`).join('');
  icons(box);
}

async function loadMine() {
  const box = document.getElementById('fb-mine');
  const { data, error } = await db.from('pran_not_feedback')
    .select('id, kind, rating, category, message, status, is_published, admin_reply, replied_at, created_at')
    .eq('user_id', me.id)
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) {
    box.innerHTML = errorState(isMissingTable(error) ? t('feedback.sql_missing') : error.message, loadMine);
    icons(box);
    return;
  }
  mine = data || [];
  renderMine();
  animateIn('#fb-mine .review-card');
}

async function onSubmit(e) {
  e.preventDefault();
  const errEl = document.getElementById('fb-error');
  const msgEl = document.getElementById('fb-message');
  const message = msgEl.value.trim();
  errEl.textContent = '';
  if (kind === 'review' && !rating) {
    errEl.textContent = t('feedback.err_rating');
    document.querySelector('#fb-stars [data-value="1"]')?.focus();
    return;
  }
  if (message.length < 5) {
    errEl.textContent = t('feedback.err_message');
    msgEl.focus();
    return;
  }

  const btn = document.getElementById('fb-submit');
  setLoading(btn, true);
  try {
    const { data, error } = await db.from('pran_not_feedback')
      .insert({ kind, rating: rating || null, category: document.getElementById('fb-category').value, message })
      .select('id, kind, rating, category, message, status, is_published, admin_reply, replied_at, created_at')
      .single();
    if (error) {
      if (String(error.message || '').includes('feedback_rate_limit')) { errEl.textContent = t('feedback.err_rate_limit'); return; }
      if (isMissingTable(error)) { errEl.textContent = t('feedback.sql_missing'); return; }
      throw error;
    }
    mine.unshift(data);
    renderMine();
    animateIn([document.querySelector('#fb-mine .review-card')]);
    msgEl.value = '';
    msgEl.dispatchEvent(new Event('input'));
    setRating(0);
    toast(t('feedback.sent'), 'success');
  } catch (err) {
    if (!navigator.onLine) { console.error(err); toast(t('errors.network'), 'error'); return; }
    handleError(err);
  } finally {
    setLoading(btn, false);
  }
}

async function onDelete(id) {
  const ok = await confirmDialog({ title: t('feedback.delete_confirm'), confirmLabel: t('common.delete'), danger: true });
  if (!ok) return;
  const { error } = await db.from('pran_not_feedback').delete().eq('id', id);
  if (error) { handleError(error); return; }
  mine = mine.filter((r) => r.id !== id);
  renderMine();
}

(async () => {
  const { user, profile } = await requireAuth();
  me = user;
  await initAppChrome({ profile, user, active: 'feedback' });
  pageEnter();

  const cat = document.getElementById('fb-category');
  cat.innerHTML = CATEGORIES.map((c) => `<option value="${c}">${esc(t(`feedback.categories.${c}`))}</option>`).join('');

  renderStars();
  setKind('review');

  const stars = document.getElementById('fb-stars');
  stars.addEventListener('click', (e) => {
    const b = e.target.closest('[data-value]');
    if (b) setRating(Number(b.dataset.value) === rating && kind === 'complaint' ? 0 : Number(b.dataset.value), true);
  });
  stars.addEventListener('mouseover', (e) => {
    const b = e.target.closest('[data-value]');
    if (b) previewStars(Number(b.dataset.value));
  });
  stars.addEventListener('mouseleave', () => previewStars(rating));
  stars.addEventListener('keydown', (e) => {
    const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    setRating(Math.min(5, Math.max(1, (rating || (step > 0 ? 0 : 2)) + step)), true);
  });

  document.querySelectorAll('input[name="fb-kind"]').forEach((r) => r.addEventListener('change', () => setKind(r.value)));

  const msg = document.getElementById('fb-message');
  const count = document.getElementById('fb-count');
  msg.addEventListener('input', () => { count.textContent = `${msg.value.length} / ${MAX_LEN}`; });

  document.getElementById('feedback-form').addEventListener('submit', onSubmit);
  document.getElementById('fb-mine').addEventListener('click', (e) => {
    const b = e.target.closest('[data-delete]');
    if (b) onDelete(b.dataset.delete);
  });

  icons();
  await loadMine();
})();
