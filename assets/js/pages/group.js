/* =====================================================================
   PRAN NÒT - pages/group.js
   Espas gwoup : chat an tan reyèl (Supabase Realtime), fichye, pataje
   nòt / kat / kou, manm, demann ak paramèt.
   ===================================================================== */
import '../supabase.js';
import { requireAuth, appUrl } from '../auth.js';
import { initAppChrome } from '../navbar.js';
import { t, formatDate } from '../i18n.js';
import {
  icons, icon, esc, toast, handleError, setLoading, pageEnter, emptyState, errorState, openModal,
  confirmDialog, getParam, isUuid, formatBytes, safeFilename, debounce,
} from '../utils.js';
import {
  personAvatar, groupAvatar, groupDisplayName, chipsFor, facultyName, kindLabel, policyLabel,
  rpcErrorMessage, isMissingNetwork, hueStyle,
} from '../network-common.js';

const db = window.db;
const BATCH = 50;
const FILE_BUCKET = 'pran-not-group-files';
const MAX_FILE = 15 * 1024 * 1024;

let me = null;
let groupId = null;
let group = null;
let members = new Map();
let messages = [];
let oldestLoaded = null;
let hasOlder = false;
let channel = null;
let replyTo = null;
let sideTab = 'members';
const signedUrls = new Map();
const typingUsers = new Map();

function fail(err) {
  const msg = rpcErrorMessage(err);
  if (msg) toast(msg, 'error');
  else handleError(err);
}

const isMod = () => Boolean(group?.is_moderator);
const isMember = () => Boolean(group?.role);
const memberName = (uid) => members.get(uid)?.full_name || t('common.student');

/* ------------------------------------------------------------------
   Antèt
   ------------------------------------------------------------------ */
function renderHead(online = 0) {
  const head = document.getElementById('gp-head');
  const title = groupDisplayName(group);
  const sub = group.kind === 'direct'
    ? [facultyName(group.peer), group.peer?.university_short].filter(Boolean).join(' · ')
    : `${kindLabel(group.kind)} · ${t('network.members', { count: group.member_count })}`;
  head.innerHTML = `
    <a class="btn-icon gp-back" href="${appUrl('pages/network.html')}" aria-label="${esc(t('common.back'))}">${icon('arrow-left')}</a>
    ${groupAvatar(group)}
    <div class="gp-head-text">
      <h1 id="gp-title" class="truncate">${esc(title)}</h1>
      <p class="truncate">${esc(sub)}${online > 0 ? ` · <span class="gp-online">${esc(t('network.online', { count: online }))}</span>` : ''}</p>
    </div>
    <button type="button" class="btn-icon gp-info-btn" id="gp-info-btn" aria-label="${esc(t('network.group_info'))}" aria-expanded="false">${icon('panel-right')}</button>`;
  icons(head);
  head.querySelector('#gp-info-btn').addEventListener('click', toggleSide);
  document.title = `${title} — Pran Nòt`;
}

function toggleSide() {
  const side = document.getElementById('gp-side');
  const open = !side.classList.contains('is-open');
  side.classList.toggle('is-open', open);
  document.getElementById('gp-info-btn')?.setAttribute('aria-expanded', String(open));
  document.body.classList.toggle('gp-side-open', open);
}

/* ------------------------------------------------------------------
   Mesaj
   ------------------------------------------------------------------ */
function linkify(text) {
  return esc(text).replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"])/g, '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>');
}

function dayLabel(d) {
  const day = new Date(d);
  const today = new Date();
  const yesterday = new Date(Date.now() - 86400000);
  if (day.toDateString() === today.toDateString()) return t('common.today');
  if (day.toDateString() === yesterday.toDateString()) return t('network.yesterday');
  return formatDate(day, { day: 'numeric', month: 'long', year: 'numeric' });
}

function attachmentHtml(m) {
  const a = m.attachment || {};
  if (m.kind === 'file') {
    const isImg = /^image\//.test(a.mime || '');
    if (isImg) {
      return `<button type="button" class="gp-image" data-open-file="${esc(a.path)}" aria-label="${esc(a.name || '')}">
        <img data-signed="${esc(a.path)}" alt="${esc(a.name || '')}" loading="lazy"></button>`;
    }
    const ext = (a.name || '').split('.').pop().toUpperCase().slice(0, 4);
    return `<button type="button" class="gp-file" data-open-file="${esc(a.path)}">
      <span class="gp-file-ext">${esc(ext || 'FILE')}</span>
      <span class="gp-file-text"><strong class="truncate">${esc(a.name || '')}</strong><span>${esc(formatBytes(a.size || 0))}</span></span>
      ${icon('download')}</button>`;
  }
  if (m.kind === 'share') {
    const isNote = a.type === 'note';
    const canCopy = a.permission === 'copy' && m.user_id !== me.id;
    const href = isNote ? appUrl(`pages/note-view.html?id=${encodeURIComponent(a.item_id)}`) : appUrl(`pages/flashcards.html?deck=${encodeURIComponent(a.item_id)}`);
    return `<div class="gp-share">
      <span class="gp-share-icon ${isNote ? 'is-note' : 'is-deck'}">${icon(isNote ? 'file-text' : 'layers')}</span>
      <div class="gp-share-text">
        <span class="gp-share-kind">${esc(t(isNote ? 'network.shared_note' : 'network.shared_deck'))}</span>
        <strong>${esc(a.title || '')}</strong>
        <span class="gp-share-perm">${icon(a.permission === 'copy' ? 'copy' : 'eye')} ${esc(t(a.permission === 'copy' ? 'network.perm_copy' : 'network.perm_view'))}</span>
      </div>
      <div class="gp-share-actions">
        <a class="btn btn-sm btn-secondary" href="${href}">${esc(t('common.open'))}</a>
        ${canCopy ? `<button type="button" class="btn btn-sm btn-primary" data-copy-shared="${esc(a.shared_id)}" data-type="${esc(a.type)}">${icon('copy-plus')}<span>${esc(t('common.copy'))}</span></button>` : ''}
      </div></div>`;
  }
  if (m.kind === 'live') {
    return `<a class="gp-share gp-live" href="${appUrl(`pages/live-listen.html?s=${encodeURIComponent(a.session_id || '')}`)}">
      <span class="gp-share-icon is-live">${icon('radio')}</span>
      <div class="gp-share-text">
        <span class="gp-share-kind">${esc(t('liveshare.chat_kind'))}</span>
        <strong>${esc(a.title || '')}</strong>
        ${a.course ? `<span class="gp-share-perm">${icon('book-open')} ${esc(a.course)}</span>` : ''}
      </div>
      <div class="gp-share-actions"><span class="btn btn-sm btn-primary">${icon('headphones')}<span>${esc(t('liveshare.open_live'))}</span></span></div>
    </a>`;
  }
  if (m.kind === 'course') {
    const days = (Array.isArray(a.schedule_days) ? a.schedule_days : []).map((d) => t(`network.day_${d}`)).join(', ');
    const hours = a.schedule_start_time ? `${String(a.schedule_start_time).slice(0, 5)}${a.schedule_end_time ? `–${String(a.schedule_end_time).slice(0, 5)}` : ''}` : '';
    return `<div class="gp-share gp-course" style="--course:${esc(/^#[0-9a-f]{3,8}$/i.test(a.color || '') ? a.color : '#F97316')}">
      <span class="gp-share-icon is-course">${icon('book-open')}</span>
      <div class="gp-share-text">
        <span class="gp-share-kind">${esc(t('network.shared_course'))}</span>
        <strong>${esc(a.name || '')}</strong>
        ${a.professor ? `<span class="gp-share-perm">${icon('user')} ${esc(a.professor)}</span>` : ''}
        ${days || hours ? `<span class="gp-share-perm">${icon('calendar-clock')} ${esc([days, hours].filter(Boolean).join(' · '))}</span>` : ''}
      </div>
      ${m.user_id !== me.id ? `<div class="gp-share-actions"><button type="button" class="btn btn-sm btn-primary" data-add-course="${esc(m.id)}">${icon('plus')}<span>${esc(t('network.add_course'))}</span></button></div>` : ''}
    </div>`;
  }
  return '';
}

function messageHtml(m, prev) {
  const mine = m.user_id === me.id;
  const grouped = prev && prev.user_id === m.user_id && !prev.deleted_at && new Date(m.created_at) - new Date(prev.created_at) < 5 * 60000
    && new Date(prev.created_at).toDateString() === new Date(m.created_at).toDateString();
  const author = members.get(m.user_id) || { id: m.user_id, full_name: t('network.former_member') };
  const time = new Date(m.created_at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  const parent = m.reply_to ? messages.find((x) => x.id === m.reply_to) : null;
  if (m.deleted_at) {
    return `<div class="gp-msg ${mine ? 'is-mine' : ''} ${grouped ? 'is-grouped' : ''}" data-id="${esc(m.id)}">
      ${!mine && group.kind !== 'direct' ? `<span class="gp-msg-av">${grouped ? '' : personAvatar(author, 'sm')}</span>` : ''}
      <div class="gp-bubble is-deleted">${icon('ban')}<span>${esc(t('network.message_deleted'))}</span></div></div>`;
  }
  const canDelete = mine || isMod();
  return `<div class="gp-msg ${mine ? 'is-mine' : ''} ${grouped ? 'is-grouped' : ''}" data-id="${esc(m.id)}">
    ${!mine && group.kind !== 'direct' ? `<span class="gp-msg-av">${grouped ? '' : personAvatar(author, 'sm')}</span>` : ''}
    <div class="gp-msg-col">
      ${!mine && !grouped && group.kind !== 'direct' ? `<span class="gp-msg-author" style="${hueStyle(author.faculty_id || author.id)}">${esc(author.full_name || t('common.student'))}</span>` : ''}
      <div class="gp-bubble ${m.kind !== 'text' ? 'has-attachment' : ''}">
        ${parent ? `<button type="button" class="gp-quote" data-jump="${esc(parent.id)}"><strong>${esc(parent.user_id === me.id ? t('network.you') : memberName(parent.user_id))}</strong><span class="truncate">${esc(parent.deleted_at ? t('network.message_deleted') : (parent.body || parent.attachment?.title || parent.attachment?.name || parent.attachment?.name || ''))}</span></button>` : ''}
        ${attachmentHtml(m)}
        ${m.body ? `<div class="gp-text">${linkify(m.body)}</div>` : ''}
        <span class="gp-time">${m.edited_at ? `${esc(t('network.edited'))} · ` : ''}${esc(time)}</span>
      </div>
    </div>
    <div class="gp-msg-actions">
      <button type="button" class="btn-icon" data-reply="${esc(m.id)}" aria-label="${esc(t('network.reply'))}" title="${esc(t('network.reply'))}">${icon('reply')}</button>
      ${mine && m.kind === 'text' ? `<button type="button" class="btn-icon" data-edit="${esc(m.id)}" aria-label="${esc(t('common.edit'))}" title="${esc(t('common.edit'))}">${icon('pencil')}</button>` : ''}
      ${canDelete ? `<button type="button" class="btn-icon" data-delete="${esc(m.id)}" aria-label="${esc(t('common.delete'))}" title="${esc(t('common.delete'))}">${icon('trash-2')}</button>` : ''}
    </div>
  </div>`;
}

function renderMessages({ keepScroll = false, toBottom = false } = {}) {
  const box = document.getElementById('gp-messages');
  const prevHeight = box.scrollHeight;
  const prevTop = box.scrollTop;
  const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 140;
  if (!messages.length) {
    box.innerHTML = `<div class="gp-empty">${emptyState({
      icon: group.kind === 'direct' ? 'hand' : 'messages-square',
      title: t(group.kind === 'direct' ? 'network.empty_dm' : 'network.empty_chat'),
      text: t('network.empty_chat_text'),
    })}</div>`;
    icons(box);
    return;
  }
  let html = hasOlder ? `<div class="gp-older"><button type="button" class="btn btn-sm btn-ghost" id="gp-older">${icon('history')}<span>${esc(t('network.load_older'))}</span></button></div>` : '';
  let lastDay = '';
  messages.forEach((m, i) => {
    const day = new Date(m.created_at).toDateString();
    if (day !== lastDay) {
      html += `<div class="gp-day"><span>${esc(dayLabel(m.created_at))}</span></div>`;
      lastDay = day;
    }
    html += messageHtml(m, i > 0 && new Date(messages[i - 1].created_at).toDateString() === day ? messages[i - 1] : null);
  });
  box.innerHTML = html;
  icons(box);
  hydrateImages(box);
  box.querySelector('#gp-older')?.addEventListener('click', loadOlder);
  if (keepScroll) box.scrollTop = box.scrollHeight - prevHeight + prevTop;
  else if (toBottom || nearBottom) box.scrollTop = box.scrollHeight;
}

async function signedUrl(path) {
  if (signedUrls.has(path)) return signedUrls.get(path);
  const { data, error } = await db.storage.from(FILE_BUCKET).createSignedUrl(path, 3600);
  if (error) throw error;
  signedUrls.set(path, data.signedUrl);
  return data.signedUrl;
}

function hydrateImages(root) {
  root.querySelectorAll('img[data-signed]').forEach(async (img) => {
    try {
      img.src = await signedUrl(img.dataset.signed);
    } catch { img.closest('.gp-image')?.classList.add('is-broken'); }
  });
}

async function fetchMessages(before = null) {
  let q = db.from('pran_not_group_messages')
    .select('id, group_id, user_id, kind, body, attachment, reply_to, edited_at, deleted_at, created_at')
    .eq('group_id', groupId)
    .order('created_at', { ascending: false })
    .limit(BATCH);
  if (before) q = q.lt('created_at', before);
  const { data, error } = await q;
  if (error) throw error;
  return (data || []).reverse();
}

async function loadOlder(e) {
  setLoading(e.currentTarget, true);
  try {
    const older = await fetchMessages(oldestLoaded);
    hasOlder = older.length === BATCH;
    if (older.length) oldestLoaded = older[0].created_at;
    messages = older.concat(messages);
    renderMessages({ keepScroll: true });
  } catch (err) {
    fail(err);
  }
}

function upsertMessage(row) {
  const i = messages.findIndex((m) => m.id === row.id);
  if (i >= 0) messages[i] = { ...messages[i], ...row };
  else {
    messages.push(row);
    messages.sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
  }
}

const markRead = debounce(() => {
  if (document.visibilityState === 'visible' && isMember()) db.rpc('pran_not_mark_group_read', { p_group: groupId }).then(() => {});
}, 800);

/* ------------------------------------------------------------------
   Realtime : nouvo mesaj, prezans, moun k ap ekri
   ------------------------------------------------------------------ */
function subscribe(priv = true) {
  channel = db.channel(`group:${groupId}`, { config: { private: priv, presence: { key: me.id } } });
  channel
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'pran_not_group_messages', filter: `group_id=eq.${groupId}` }, async ({ new: row }) => {
      if (!members.has(row.user_id)) await loadMembers();
      upsertMessage(row);
      typingUsers.delete(row.user_id);
      renderTyping();
      renderMessages({ toBottom: row.user_id === me.id });
      markRead();
    })
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'pran_not_group_messages', filter: `group_id=eq.${groupId}` }, ({ new: row }) => {
      upsertMessage(row);
      renderMessages();
    })
    .on('presence', { event: 'sync' }, () => {
      const online = Object.keys(channel.presenceState()).filter((k) => k !== me.id).length;
      renderHead(online);
    })
    .on('broadcast', { event: 'typing' }, ({ payload }) => {
      if (!payload?.user || payload.user === me.id) return;
      clearTimeout(typingUsers.get(payload.user));
      typingUsers.set(payload.user, setTimeout(() => { typingUsers.delete(payload.user); renderTyping(); }, 3500));
      renderTyping();
    })
    .subscribe(async (status) => {
      if (status === 'SUBSCRIBED') await channel.track({ at: Date.now() });
      // Pwojè san Realtime Authorization : retounen sou kanal piblik la
      if (priv && (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT')) {
        db.removeChannel(channel);
        subscribe(false);
      }
    });
}

function renderTyping() {
  const box = document.getElementById('gp-typing');
  const names = [...typingUsers.keys()].map((uid) => memberName(uid).split(' ')[0]);
  box.innerHTML = names.length
    ? `<span class="gp-dots"><i></i><i></i><i></i></span>${esc(t(names.length > 1 ? 'network.typing_many' : 'network.typing', { name: names.join(', ') }))}`
    : '';
}

let lastTypingSent = 0;
function sendTyping() {
  if (!channel || Date.now() - lastTypingSent < 2500) return;
  lastTypingSent = Date.now();
  channel.send({ type: 'broadcast', event: 'typing', payload: { user: me.id } });
}

/* ------------------------------------------------------------------
   Voye mesaj, fichye, pataje
   ------------------------------------------------------------------ */
async function insertMessage(payload) {
  const { data, error } = await db.from('pran_not_group_messages')
    .insert({ group_id: groupId, user_id: me.id, ...payload })
    .select('id, group_id, user_id, kind, body, attachment, reply_to, edited_at, deleted_at, created_at')
    .single();
  if (error) throw error;
  upsertMessage(data);
  renderMessages({ toBottom: true });
  return data;
}

function setReply(m) {
  replyTo = m;
  const box = document.getElementById('gp-reply');
  if (!m) { box.hidden = true; box.innerHTML = ''; return; }
  box.hidden = false;
  box.innerHTML = `${icon('reply')}<div class="flex-1 min-w-0"><strong>${esc(m.user_id === me.id ? t('network.you') : memberName(m.user_id))}</strong>
    <span class="truncate">${esc(m.body || m.attachment?.title || m.attachment?.name || '')}</span></div>
    <button type="button" class="btn-icon" id="gp-reply-x" aria-label="${esc(t('common.cancel'))}">${icon('x')}</button>`;
  icons(box);
  box.querySelector('#gp-reply-x').addEventListener('click', () => setReply(null));
  document.getElementById('gp-input').focus();
}

async function onSubmit(e) {
  e.preventDefault();
  const input = document.getElementById('gp-input');
  const body = input.value.trim();
  if (!body) return;
  const btn = document.getElementById('gp-send');
  setLoading(btn, true);
  try {
    await insertMessage({ kind: 'text', body, reply_to: replyTo?.id || null });
    input.value = '';
    autosize(input);
    setReply(null);
  } catch (err) {
    fail(err);
  } finally {
    setLoading(btn, false);
    input.focus();
  }
}

function autosize(el) {
  el.style.height = 'auto';
  el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
}

async function uploadFile(file) {
  if (!file) return;
  if (file.size > MAX_FILE) { toast(t('network.file_too_big'), 'error'); return; }
  const ext = (file.name.split('.').pop() || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 6) || 'bin';
  const path = `${groupId}/${me.id}/${Date.now()}-${safeFilename(file.name.replace(/\.[^.]+$/, ''), ext)}`;
  const btn = document.getElementById('gp-attach');
  setLoading(btn, true);
  toast(t('network.uploading'), 'info');
  try {
    const { error } = await db.storage.from(FILE_BUCKET).upload(path, file, { contentType: file.type || undefined, upsert: false });
    if (error) throw error;
    await insertMessage({ kind: 'file', body: null, attachment: { path, name: file.name.slice(0, 160), size: file.size, mime: file.type || '' } });
  } catch (err) {
    fail(err);
  } finally {
    setLoading(btn, false);
  }
}

async function openShareModal() {
  const m = openModal({
    title: t('network.share_content'),
    size: 'lg',
    body: `
      <div class="segmented mb-4" role="tablist" id="sh-tabs">
        <button type="button" data-k="note" aria-selected="true">${icon('file-text')}<span>${esc(t('nav.notes'))}</span></button>
        <button type="button" data-k="deck" aria-selected="false">${icon('layers')}<span>${esc(t('network.decks'))}</span></button>
        <button type="button" data-k="course" aria-selected="false">${icon('book-open')}<span>${esc(t('nav.courses'))}</span></button>
      </div>
      <div class="input-group mb-3">${icon('search')}<input type="search" class="input" id="sh-q" placeholder="${esc(t('common.search'))}"></div>
      <div class="sh-list" id="sh-list"></div>
      <div class="grid grid-2 mt-4" id="sh-opts">
        <div class="field" id="sh-perm-field"><label for="sh-perm">${esc(t('network.permission'))}</label>
          <select class="select" id="sh-perm">
            <option value="copy">${esc(t('network.perm_copy'))}</option>
            <option value="view">${esc(t('network.perm_view'))}</option>
          </select></div>
        <div class="field"><label for="sh-comment">${esc(t('network.comment'))} <span class="muted font-normal">(${esc(t('common.optional'))})</span></label>
          <input class="input" id="sh-comment" maxlength="500"></div>
      </div>`,
    footer: `<button type="button" class="btn btn-secondary" data-close>${esc(t('common.cancel'))}</button>
             <button type="button" class="btn btn-primary" id="sh-ok" disabled>${icon('send')}<span>${esc(t('network.share'))}</span></button>`,
  });
  icons(m.el);
  let kind = 'note';
  let picked = null;
  const cache = {};
  const listEl = m.el.querySelector('#sh-list');
  const okBtn = m.el.querySelector('#sh-ok');

  const load = async () => {
    picked = null;
    okBtn.disabled = true;
    m.el.querySelector('#sh-perm-field').hidden = kind === 'course';
    listEl.innerHTML = `<div class="skeleton" style="height:56px;border-radius:12px"></div>`;
    try {
      if (!cache[kind]) {
        let q;
        if (kind === 'note') q = db.from('pran_not_notes').select('id, title, updated_at').eq('user_id', me.id).order('updated_at', { ascending: false }).limit(100);
        if (kind === 'deck') q = db.from('pran_not_flashcard_decks').select('id, title, updated_at').eq('user_id', me.id).order('updated_at', { ascending: false }).limit(100);
        if (kind === 'course') q = db.from('pran_not_courses').select('id, name, professor, semester, credits, schedule_days, schedule_start_time, schedule_end_time, color, updated_at').eq('user_id', me.id).eq('archived', false).order('name').limit(100);
        const { data, error } = await q;
        if (error) throw error;
        cache[kind] = data || [];
      }
      draw();
    } catch (err) {
      listEl.innerHTML = errorState(err.message, load);
    }
  };
  const draw = () => {
    const q = m.el.querySelector('#sh-q').value.trim().toLowerCase();
    const rows = (cache[kind] || []).filter((r) => !q || (r.title || r.name || '').toLowerCase().includes(q));
    if (picked && !rows.some((r) => r.id === picked.id)) { picked = null; okBtn.disabled = true; }
    listEl.innerHTML = rows.length ? rows.map((r) => `
      <label class="sh-item">
        <input type="radio" name="sh-item" value="${esc(r.id)}" ${picked?.id === r.id ? 'checked' : ''}>
        <span class="icon-chip sm">${icon(kind === 'note' ? 'file-text' : kind === 'deck' ? 'layers' : 'book-open')}</span>
        <span class="flex-1 min-w-0"><strong class="truncate">${esc(r.title || r.name || '')}</strong>
          <span class="text-xs muted">${esc(kind === 'course' ? (r.professor || '') : formatDate(r.updated_at))}</span></span>
      </label>`).join('') : `<p class="muted text-sm">${esc(t('network.nothing_to_share'))}</p>`;
    icons(listEl);
    listEl.querySelectorAll('input[name="sh-item"]').forEach((r) => r.addEventListener('change', () => {
      picked = cache[kind].find((x) => x.id === r.value);
      okBtn.disabled = !picked;
    }));
  };
  m.el.querySelectorAll('#sh-tabs [data-k]').forEach((b) => b.addEventListener('click', () => {
    kind = b.dataset.k;
    m.el.querySelectorAll('#sh-tabs [data-k]').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
    load();
  }));
  m.el.querySelector('#sh-q').addEventListener('input', debounce(draw, 120));
  okBtn.addEventListener('click', async () => {
    if (!picked) return;
    setLoading(okBtn, true);
    const comment = m.el.querySelector('#sh-comment').value.trim() || null;
    try {
      if (kind === 'course') {
        const { id, updated_at: _u, ...snap } = picked;
        await insertMessage({ kind: 'course', body: comment, attachment: { ...snap, course_id: id } });
      } else {
        const { error } = await db.rpc('pran_not_share_to_group', {
          p_group: groupId, p_type: kind, p_item: picked.id, p_permission: m.el.querySelector('#sh-perm').value, p_comment: comment,
        });
        if (error) throw error;
        await refreshLatest();
        loadShared();
      }
      m.close();
      toast(t('network.shared_ok'), 'success');
    } catch (err) {
      setLoading(okBtn, false);
      fail(err);
    }
  });
  load();
}

async function refreshLatest() {
  const latest = await fetchMessages();
  latest.forEach(upsertMessage);
  renderMessages({ toBottom: true });
}

/* ------------------------------------------------------------------
   Aksyon sou mesaj
   ------------------------------------------------------------------ */
async function onMessagesClick(e) {
  const el = e.target.closest('button');
  if (!el) return;
  const d = el.dataset;
  const find = (id) => messages.find((m) => m.id === id);
  if (d.reply) setReply(find(d.reply));
  if (d.jump) {
    const target = document.querySelector(`.gp-msg[data-id="${CSS.escape(d.jump)}"]`);
    target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    target?.classList.add('is-flash');
    setTimeout(() => target?.classList.remove('is-flash'), 1400);
  }
  if (d.edit) {
    const m = find(d.edit);
    const m2 = openModal({
      title: t('common.edit'),
      body: `<textarea class="textarea" id="ed-body" maxlength="4000" rows="4">${esc(m.body || '')}</textarea>`,
      footer: `<button type="button" class="btn btn-secondary" data-close>${esc(t('common.cancel'))}</button><button type="button" class="btn btn-primary" id="ed-ok">${esc(t('common.save'))}</button>`,
    });
    m2.el.querySelector('#ed-ok').addEventListener('click', async () => {
      const body = m2.el.querySelector('#ed-body').value.trim();
      if (!body) return;
      const { data, error } = await db.from('pran_not_group_messages').update({ body }).eq('id', m.id).select().single();
      if (error) { fail(error); return; }
      upsertMessage(data); renderMessages(); m2.close();
    });
  }
  if (d.delete) {
    const ok = await confirmDialog({ title: t('network.delete_message'), message: t('network.delete_message_text'), danger: true, confirmLabel: t('common.delete') });
    if (!ok) return;
    const m = find(d.delete);
    const { data, error } = await db.from('pran_not_group_messages').update({ deleted_at: new Date().toISOString() }).eq('id', d.delete).select().single();
    if (error) { fail(error); return; }
    upsertMessage(data); renderMessages();
    if (m?.kind === 'file' && m.attachment?.path && m.user_id === me.id) db.storage.from(FILE_BUCKET).remove([m.attachment.path]).then(() => {});
  }
  if (d.openFile) {
    try { window.open(await signedUrl(d.openFile), '_blank', 'noopener'); } catch (err) { fail(err); }
  }
  if (d.copyShared) {
    setLoading(el, true);
    try {
      const { data: newId, error } = await db.rpc('pran_not_copy_shared_item', { p_shared_id: d.copyShared });
      if (error) throw error;
      toast(t('network.copied_to_mine'), 'success');
      if (newId) location.href = appUrl(d.type === 'note' ? `pages/note-view.html?id=${newId}` : `pages/flashcards.html`);
    } catch (err) { setLoading(el, false); fail(err); }
  }
  if (d.addCourse) {
    const a = find(d.addCourse)?.attachment || {};
    setLoading(el, true);
    try {
      const { error } = await db.from('pran_not_courses').insert({
        user_id: me.id,
        name: String(a.name || '').slice(0, 160) || t('nav.courses'),
        professor: a.professor || null,
        semester: a.semester || null,
        credits: Number.isInteger(a.credits) ? a.credits : null,
        schedule_days: Array.isArray(a.schedule_days) ? a.schedule_days.filter((x) => typeof x === 'string').slice(0, 7) : [],
        schedule_start_time: a.schedule_start_time || null,
        schedule_end_time: a.schedule_end_time || null,
        color: /^#[0-9a-f]{3,8}$/i.test(a.color || '') ? a.color : '#F97316',
      });
      if (error) throw error;
      toast(t('network.course_added'), 'success');
      el.replaceWith(Object.assign(document.createElement('span'), { className: 'nw-muted-pill', textContent: t('network.course_added_short') }));
    } catch (err) { setLoading(el, false); fail(err); }
  }
}

/* ------------------------------------------------------------------
   Panno sou kote : manm, pataje, demann, enfo
   ------------------------------------------------------------------ */
async function loadMembers() {
  const { data, error } = await db.rpc('pran_not_group_member_cards', { p_group: groupId });
  if (error) throw error;
  members = new Map((data || []).map((p) => [p.id, p]));
}

function renderSide() {
  const side = document.getElementById('gp-side');
  const tabs = group.kind === 'direct'
    ? [['members', 'user', t('network.profile_tab')], ['shared', 'folder-open', t('network.shared_tab')]]
    : [['members', 'users', t('network.members_tab')], ['shared', 'folder-open', t('network.shared_tab')],
      ...(isMod() && group.kind === 'custom' ? [['requests', 'inbox', t('network.tab_requests')]] : []),
      ['info', 'settings-2', t('network.info_tab')]];
  if (!tabs.some(([k]) => k === sideTab)) sideTab = 'members';
  side.innerHTML = `
    <div class="gp-side-head">
      <div class="gp-side-tabs" role="tablist">
        ${tabs.map(([k, ic, label]) => `<button type="button" role="tab" data-side="${k}" aria-selected="${k === sideTab}">${icon(ic)}<span>${esc(label)}</span>${k === 'requests' && group.pending_requests > 0 ? `<span class="nw-tab-badge">${group.pending_requests}</span>` : ''}</button>`).join('')}
      </div>
      <button type="button" class="btn-icon gp-side-close" data-close-side aria-label="${esc(t('common.close'))}">${icon('x')}</button>
    </div>
    <div class="gp-side-body" id="gp-side-body"></div>`;
  icons(side);
  side.querySelectorAll('[data-side]').forEach((b) => b.addEventListener('click', () => { sideTab = b.dataset.side; renderSide(); }));
  side.querySelector('[data-close-side]').addEventListener('click', toggleSide);
  ({ members: renderMembersTab, shared: loadShared, requests: loadRequestsTab, info: renderInfoTab })[sideTab]();
}

function renderMembersTab() {
  const body = document.getElementById('gp-side-body');
  if (!body) return;
  if (group.kind === 'direct') {
    const p = group.peer || {};
    body.innerHTML = `<div class="gp-peer" style="--hue:0">
      ${personAvatar(p, 'xl')}
      <h2>${esc(p.full_name || '')}</h2>
      <p class="muted text-sm">${esc(p.university || '')}</p>
      <div class="nw-chips is-center">${chipsFor({ ...p, university: null, university_short: null })}</div></div>`;
    icons(body);
    return;
  }
  const list = [...members.values()];
  const canManage = group.role === 'owner' && group.kind === 'custom';
  body.innerHTML = `<p class="gp-side-count">${esc(t('network.members', { count: list.length }))}</p>
    <div class="gp-members">${list.map((p) => `
      <div class="gp-member">
        ${personAvatar(p)}
        <div class="flex-1 min-w-0">
          <div class="gp-member-name truncate">${esc(p.full_name || t('common.student'))}${p.id === me.id ? ` <span class="muted">(${esc(t('network.you'))})</span>` : ''}</div>
          <div class="gp-member-sub truncate">${esc([facultyName(p), p.university_short].filter(Boolean).join(' · '))}</div>
        </div>
        ${p.role !== 'viewer' ? `<span class="badge ${p.role === 'owner' ? 'badge-accent' : 'badge-info'}">${esc(t(`network.role_${p.role}`))}</span>` : ''}
        ${canManage && p.id !== me.id ? `<button type="button" class="btn-icon" data-member-menu="${esc(p.id)}" aria-label="${esc(t('network.manage_member'))}">${icon('more-vertical')}</button>` : ''}
      </div>`).join('')}</div>`;
  icons(body);
  body.querySelectorAll('[data-member-menu]').forEach((b) => b.addEventListener('click', () => manageMember(members.get(b.dataset.memberMenu))));
}

function manageMember(p) {
  const m = openModal({
    title: p.full_name || t('common.student'),
    body: `<div class="stack-sm">
      <button type="button" class="btn btn-secondary btn-block" data-role="${p.role === 'editor' ? 'viewer' : 'editor'}">${icon(p.role === 'editor' ? 'shield-off' : 'shield-check')}<span>${esc(t(p.role === 'editor' ? 'network.remove_moderator' : 'network.make_moderator'))}</span></button>
      <button type="button" class="btn btn-danger btn-block" data-remove>${icon('user-minus')}<span>${esc(t('network.remove_member'))}</span></button></div>`,
  });
  icons(m.el);
  m.el.querySelector('[data-role]').addEventListener('click', async (e) => {
    const { error } = await db.from('pran_not_group_members').update({ role: e.currentTarget.dataset.role }).eq('group_id', groupId).eq('user_id', p.id);
    if (error) { fail(error); return; }
    m.close(); await loadMembers(); renderSide();
  });
  m.el.querySelector('[data-remove]').addEventListener('click', async () => {
    const { error } = await db.from('pran_not_group_members').delete().eq('group_id', groupId).eq('user_id', p.id);
    if (error) { fail(error); return; }
    m.close(); await loadMembers(); group.member_count = members.size; renderHead(); renderSide();
  });
}

async function loadShared() {
  const body = document.getElementById('gp-side-body');
  if (!body || sideTab !== 'shared') return;
  const { data: rows, error } = await db.from('pran_not_group_messages').select('*')
    .eq('group_id', groupId).in('kind', ['share', 'file', 'course']).is('deleted_at', null)
    .order('created_at', { ascending: false }).limit(100);
  if (sideTab !== 'shared') return;
  const items = error ? messages.filter((m) => !m.deleted_at && ['share', 'file', 'course'].includes(m.kind)).reverse() : (rows || []);
  body.innerHTML = items.length ? `<div class="gp-shared">${items.map((m) => {
    const a = m.attachment || {};
    const ic = m.kind === 'file' ? (/^image\//.test(a.mime || '') ? 'image' : 'file') : m.kind === 'course' ? 'book-open' : a.type === 'note' ? 'file-text' : 'layers';
    return `<button type="button" class="gp-shared-item" data-jump="${esc(m.id)}">
      <span class="icon-chip sm">${icon(ic)}</span>
      <span class="flex-1 min-w-0"><strong class="truncate">${esc(a.title || a.name || '')}</strong>
      <span class="text-xs muted truncate">${esc(memberName(m.user_id))} · ${esc(formatDate(m.created_at))}</span></span></button>`;
  }).join('')}</div><p class="text-xs muted mt-3">${esc(t('network.shared_hint'))}</p>`
    : emptyState({ icon: 'folder-open', title: t('network.no_shared'), text: t('network.no_shared_text') });
  icons(body);
  body.querySelectorAll('[data-jump]').forEach((b) => b.addEventListener('click', () => {
    if (window.matchMedia('(max-width: 1023px)').matches) toggleSide();
    const target = document.querySelector(`.gp-msg[data-id="${CSS.escape(b.dataset.jump)}"]`);
    target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    target?.classList.add('is-flash');
    setTimeout(() => target?.classList.remove('is-flash'), 1400);
  }));
}

async function loadRequestsTab() {
  const body = document.getElementById('gp-side-body');
  body.innerHTML = '<div class="skeleton" style="height:64px;border-radius:12px"></div>';
  try {
    const { data, error } = await db.rpc('pran_not_group_requests_list', { p_group: groupId });
    if (error) throw error;
    const list = data || [];
    group.pending_requests = list.length;
    body.innerHTML = list.length ? list.map((r) => `
      <div class="gp-request">
        <div class="row gap-3">${personAvatar(r.profile)}
          <div class="flex-1 min-w-0"><div class="gp-member-name truncate">${esc(r.profile?.full_name || '')}</div>
          <div class="gp-member-sub truncate">${esc([facultyName(r.profile), r.profile?.university_short].filter(Boolean).join(' · '))}</div></div></div>
        ${r.message ? `<p class="nw-request-msg">“${esc(r.message)}”</p>` : ''}
        <div class="row gap-2 mt-2">
          <button type="button" class="btn btn-sm btn-primary flex-1" data-decide="${esc(r.id)}" data-accept="1">${icon('check')}<span>${esc(t('network.accept'))}</span></button>
          <button type="button" class="btn btn-sm btn-ghost flex-1" data-decide="${esc(r.id)}" data-accept="0">${icon('x')}<span>${esc(t('network.decline'))}</span></button>
        </div>
      </div>`).join('') : emptyState({ icon: 'inbox', title: t('network.no_group_requests') });
    icons(body);
    body.querySelectorAll('[data-decide]').forEach((b) => b.addEventListener('click', async () => {
      setLoading(b, true);
      const { error: err } = await db.rpc('pran_not_decide_join_request', { p_request: b.dataset.decide, p_accept: b.dataset.accept === '1' });
      if (err) { setLoading(b, false); fail(err); return; }
      if (b.dataset.accept === '1') { await loadMembers(); group.member_count = members.size; renderHead(); }
      renderSide();
    }));
  } catch (err) {
    body.innerHTML = errorState(err.message, loadRequestsTab);
  }
}

function renderInfoTab() {
  const body = document.getElementById('gp-side-body');
  const editable = isMod() && group.kind === 'custom';
  body.innerHTML = `
    <div class="gp-info">
      ${groupAvatar(group, 'xl')}
      <h2>${esc(group.name)}</h2>
      <div class="nw-chips is-center">
        <span class="nw-chip nw-chip-plain">${icon(group.join_policy === 'open' ? 'globe' : group.join_policy === 'invite' ? 'key-round' : 'shield-check')}<span>${esc(policyLabel(group.join_policy))}</span></span>
        <span class="nw-chip nw-chip-plain">${icon('calendar')}<span>${esc(formatDate(group.created_at))}</span></span>
      </div>
      ${group.description ? `<p class="gp-info-desc">${esc(group.description)}</p>` : ''}
      ${group.invite_code ? `<div class="gp-invite"><span>${esc(t('network.invite_code'))}</span><strong>${esc(group.invite_code)}</strong>
        <button type="button" class="btn btn-sm btn-secondary" id="gp-copy-code">${icon('copy')}<span>${esc(t('common.copy'))}</span></button></div>` : ''}
      <div class="stack-sm mt-4">
        ${editable ? `<button type="button" class="btn btn-secondary btn-block" id="gp-edit">${icon('pencil')}<span>${esc(t('network.edit_group'))}</span></button>` : ''}
        ${group.role && group.role !== 'owner' ? `<button type="button" class="btn btn-danger btn-block" id="gp-leave">${icon('log-out')}<span>${esc(t('network.leave_group'))}</span></button>` : ''}
        ${group.role === 'owner' && group.kind === 'custom' ? `<button type="button" class="btn btn-danger btn-block" id="gp-delete">${icon('trash-2')}<span>${esc(t('network.delete_group'))}</span></button>` : ''}
      </div>
    </div>`;
  icons(body);
  body.querySelector('#gp-copy-code')?.addEventListener('click', () => {
    navigator.clipboard?.writeText(group.invite_code);
    toast(t('common.copied'), 'success');
  });
  body.querySelector('#gp-edit')?.addEventListener('click', editGroup);
  body.querySelector('#gp-leave')?.addEventListener('click', async () => {
    const ok = await confirmDialog({ title: t('network.leave_group'), message: t('network.leave_confirm'), danger: true, confirmLabel: t('network.leave_group') });
    if (!ok) return;
    const { error } = await db.from('pran_not_group_members').delete().eq('group_id', groupId).eq('user_id', me.id);
    if (error) { fail(error); return; }
    location.href = appUrl('pages/network.html');
  });
  body.querySelector('#gp-delete')?.addEventListener('click', async () => {
    const ok = await confirmDialog({ title: t('network.delete_group'), message: t('network.delete_confirm'), danger: true, confirmLabel: t('common.delete') });
    if (!ok) return;
    const { data: files } = await db.from('pran_not_group_messages').select('attachment').eq('group_id', groupId).eq('kind', 'file');
    const paths = (files || []).map((f) => f.attachment?.path).filter((p) => typeof p === 'string' && p.startsWith(`${groupId}/`));
    if (paths.length) await db.storage.from(FILE_BUCKET).remove(paths);
    const { error } = await db.from('pran_not_study_groups').delete().eq('id', groupId);
    if (error) { fail(error); return; }
    location.href = appUrl('pages/network.html');
  });
}

function editGroup() {
  const m = openModal({
    title: t('network.edit_group'),
    body: `
      <div class="field"><label for="eg-name">${esc(t('network.group_name'))}</label><input class="input" id="eg-name" maxlength="80" value="${esc(group.name)}"></div>
      <div class="field"><label for="eg-desc">${esc(t('network.group_desc'))}</label><textarea class="textarea" id="eg-desc" maxlength="500" rows="3">${esc(group.description || '')}</textarea></div>
      <div class="field"><label for="eg-policy">${esc(t('network.who_can_join'))}</label>
        <select class="select" id="eg-policy">${['request', 'open', 'invite'].map((p) => `<option value="${p}" ${p === group.join_policy ? 'selected' : ''}>${esc(policyLabel(p))} — ${esc(t(`network.policy_${p}_desc`))}</option>`).join('')}</select></div>`,
    footer: `<button type="button" class="btn btn-secondary" data-close>${esc(t('common.cancel'))}</button><button type="button" class="btn btn-primary" id="eg-ok">${esc(t('common.save'))}</button>`,
  });
  m.el.querySelector('#eg-ok').addEventListener('click', async (e) => {
    const name = m.el.querySelector('#eg-name').value.trim();
    if (name.length < 2) { toast(t('network.group_name_short'), 'warning'); return; }
    setLoading(e.currentTarget, true);
    const patch = { name, description: m.el.querySelector('#eg-desc').value.trim() || null, join_policy: m.el.querySelector('#eg-policy').value };
    const { error } = await db.from('pran_not_study_groups').update(patch).eq('id', groupId);
    if (error) { setLoading(e.currentTarget, false); fail(error); return; }
    Object.assign(group, patch);
    m.close(); renderHead(); renderSide();
  });
}

/* ------------------------------------------------------------------
   Moun ki poko manm
   ------------------------------------------------------------------ */
function renderJoin() {
  const box = document.getElementById('gp-join');
  document.getElementById('gp-composer').hidden = true;
  box.hidden = false;
  document.getElementById('gp-messages').innerHTML = `<div class="gp-preview">
    ${groupAvatar(group, 'xl')}
    <h2>${esc(group.name)}</h2>
    <p class="muted">${esc(group.description || kindLabel(group.kind))}</p>
    <div class="nw-chips is-center">
      <span class="nw-chip nw-chip-plain">${icon('users')}<span>${esc(t('network.members', { count: group.member_count }))}</span></span>
      <span class="nw-chip nw-chip-plain">${icon(group.join_policy === 'open' ? 'globe' : 'shield-check')}<span>${esc(policyLabel(group.join_policy))}</span></span>
    </div></div>`;
  box.innerHTML = group.is_pending && group.join_policy !== 'open'
    ? `<span class="nw-muted-pill">${icon('clock')}<span>${esc(t('network.pending_long'))}</span></span>`
    : `${group.join_policy === 'request' ? `<input class="input" id="gp-join-msg" maxlength="300" placeholder="${esc(t('network.request_message_ph'))}">` : ''}
       <button type="button" class="btn btn-primary" id="gp-join-btn">${icon(group.join_policy === 'open' ? 'log-in' : 'send')}<span>${esc(t(group.join_policy === 'open' ? 'network.join' : 'network.request_join'))}</span></button>`;
  icons(document.getElementById('gp-shell'));
  box.querySelector('#gp-join-btn')?.addEventListener('click', async (e) => {
    setLoading(e.currentTarget, true);
    const { data, error } = await db.rpc('pran_not_request_join', { p_group: groupId, p_message: box.querySelector('#gp-join-msg')?.value || null });
    if (error) { setLoading(e.currentTarget, false); fail(error); return; }
    if (data === 'pending') { group.is_pending = true; renderJoin(); toast(t('network.request_sent'), 'success'); return; }
    location.reload();
  });
  document.getElementById('gp-side').innerHTML = '';
  document.getElementById('gp-shell').classList.add('is-preview');
}

/* ------------------------------------------------------------------
   Demaraj
   ------------------------------------------------------------------ */
(async () => {
  const auth = await requireAuth();
  me = auth.user;
  await initAppChrome({ profile: auth.profile, user: me, active: 'network', showFab: false });
  pageEnter();

  groupId = getParam('id');
  const msgBox = document.getElementById('gp-messages');
  if (!isUuid(groupId)) {
    msgBox.innerHTML = emptyState({ icon: 'search-x', title: t('network.group_not_found'), action: `<a class="btn btn-primary" href="${appUrl('pages/network.html')}">${esc(t('nav.network'))}</a>` });
    icons(msgBox);
    return;
  }
  try {
    const { data, error } = await db.rpc('pran_not_group_detail', { p_group: groupId });
    if (error) throw error;
    group = data;
  } catch (err) {
    if (isMissingNetwork(err)) {
      document.getElementById('gp-setup').innerHTML = `<div class="alert alert-warning">${icon('database')}<div>${esc(t('network.setup_sql'))}</div></div>`;
      icons(document.getElementById('gp-setup'));
    }
    msgBox.innerHTML = emptyState({ icon: 'lock', title: t('network.group_not_found'), text: rpcErrorMessage(err) || '', action: `<a class="btn btn-primary" href="${appUrl('pages/network.html')}">${esc(t('nav.network'))}</a>` });
    icons(msgBox);
    document.getElementById('gp-head').querySelectorAll('.skeleton').forEach((s) => s.remove());
    return;
  }

  renderHead();
  if (!isMember()) { renderJoin(); return; }

  document.getElementById('gp-composer').hidden = false;
  try {
    await loadMembers();
    messages = await fetchMessages();
    hasOlder = messages.length === BATCH;
    oldestLoaded = messages[0]?.created_at || null;
  } catch (err) {
    msgBox.innerHTML = errorState(err.message, () => location.reload());
    return;
  }
  renderMessages({ toBottom: true });
  if (location.hash === '#requests' && isMod()) sideTab = 'requests';
  renderSide();
  if (location.hash === '#requests' && window.matchMedia('(max-width: 1023px)').matches) toggleSide();
  subscribe();
  markRead();

  const input = document.getElementById('gp-input');
  input.addEventListener('input', () => { autosize(input); sendTyping(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && window.matchMedia('(pointer: fine)').matches) {
      e.preventDefault();
      document.getElementById('gp-composer').requestSubmit();
    }
  });
  document.getElementById('gp-composer').addEventListener('submit', onSubmit);
  document.getElementById('gp-attach').addEventListener('click', () => document.getElementById('gp-file').click());
  document.getElementById('gp-file').addEventListener('change', (e) => { uploadFile(e.target.files[0]); e.target.value = ''; });
  document.getElementById('gp-share').addEventListener('click', openShareModal);
  msgBox.addEventListener('click', onMessagesClick);
  document.addEventListener('visibilitychange', markRead);
  window.addEventListener('beforeunload', () => { if (channel) db.removeChannel(channel); });
})();
