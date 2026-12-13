/* =====================================================================
   PRAN NÒT - pages/live-listen.js
   Kou an dirèk pataje :
   - san paramèt : lis kou yo pataje avè m (an dirèk + anrejistre)
   - ?s=<id> : koute an dirèk (WebRTC), transkripsyon an dirèk,
     anrejistreman pa segman ak nòt la apre kou a
   ===================================================================== */
import '../supabase.js';
import { requireAuth, appUrl } from '../auth.js';
import { initAppChrome } from '../navbar.js';
import { t, formatDate } from '../i18n.js';
import {
  icons, icon, esc, toast, setLoading, pageEnter, emptyState, errorState, getParam, isUuid,
  formatDuration, downloadBlob, safeFilename,
} from '../utils.js';
import { personAvatar, chipsFor, shortTime, rpcErrorMessage, isMissingNetwork, groupDisplayName } from '../network-common.js';
import { LiveListener, MAX_LISTENERS } from '../live-rtc.js';

const db = window.db;
const AUDIO_BUCKET = 'pran-not-live-audio';
const root = document.getElementById('ls-root');
const audioEl = document.getElementById('ls-audio');

let me = null;
let sessionId = null;
let detail = null;
let rtc = null;
let listenState = 'idle'; // idle | joining | connecting | waiting_host | on_air | paused | full | failed | needs_tap
let joinTimer = null;
let pollTimer = null;
let interim = '';
const signed = new Map();

function fail(err) {
  toast(isMissingNetwork(err) ? t('liveshare.setup_sql') : rpcErrorMessage(err), 'error');
}

/* ------------------------------------------------------------------
   Lis kou pataje yo
   ------------------------------------------------------------------ */
async function renderList() {
  try {
    const { data, error } = await db.rpc('pran_not_live_shared_with_me', { p_limit: 60 });
    if (error) throw error;
    const rows = data || [];
    root.innerHTML = `
      <section class="ls-hero">
        <div class="ls-hero-icon">${icon('radio')}</div>
        <div><span class="nw-eyebrow">${esc(t('liveshare.eyebrow'))}</span>
          <h1>${esc(t('liveshare.list_title'))}</h1>
          <p>${esc(t('liveshare.list_sub'))}</p></div>
      </section>
      ${rows.length ? `<div class="ls-list">${rows.map((s) => `
        <a class="ls-card" href="${appUrl(`pages/live-listen.html?s=${encodeURIComponent(s.id)}`)}">
          ${personAvatar(s.host || {})}
          <span class="flex-1 min-w-0">
            <strong class="truncate">${esc(s.title)}</strong>
            <span class="text-xs muted truncate">${esc([s.is_host ? t('network.you') : s.host?.full_name, s.course_name, formatDate(s.started_at)].filter(Boolean).join(' · '))}</span>
          </span>
          ${s.status === 'live'
            ? `<span class="ls-badge is-live"><span class="ls-live-dot"></span>${esc(t('liveshare.badge_live'))}</span>`
            : `<span class="ls-badge">${icon('audio-lines')} ${esc(t('liveshare.segments', { count: s.segments || 0 }))}</span>`}
        </a>`).join('')}</div>`
        : emptyState({ icon: 'radio', title: t('liveshare.list_empty'), text: t('liveshare.list_empty_text'),
          action: `<a class="btn btn-primary" href="${appUrl('pages/network.html')}">${icon('users')}<span>${esc(t('nav.network'))}</span></a>` })}`;
    icons(root);
    pageEnter();
  } catch (err) {
    root.innerHTML = isMissingNetwork(err)
      ? emptyState({ icon: 'database', title: t('liveshare.setup_sql') })
      : errorState(rpcErrorMessage(err), renderList);
    icons(root);
  }
}

/* ------------------------------------------------------------------
   Detay yon sesyon
   ------------------------------------------------------------------ */
async function loadDetail() {
  const { data, error } = await db.rpc('pran_not_live_detail', { p_session: sessionId });
  if (error) throw error;
  detail = data;
  return data;
}

function stateText() {
  const map = {
    idle: 'liveshare.state_idle', joining: 'liveshare.state_connecting', connecting: 'liveshare.state_connecting',
    waiting_host: 'liveshare.state_waiting', on_air: 'liveshare.state_on_air', paused: 'liveshare.state_paused',
    full: 'liveshare.state_full', failed: 'liveshare.state_failed', needs_tap: 'liveshare.state_tap',
  };
  return t(map[listenState] || map.idle, { max: detail?.max_listeners || MAX_LISTENERS });
}

function playerHtml() {
  if (detail.status !== 'live') {
    return `<div class="ls-player is-ended">${icon('circle-check')}<div><strong>${esc(t('liveshare.ended_title'))}</strong>
      <span>${esc(t('liveshare.ended_text'))}</span></div></div>`;
  }
  if (detail.is_host) {
    return `<div class="ls-player">${icon('radio-tower')}<div><strong>${esc(t('liveshare.you_are_host'))}</strong>
      <span>${esc(t('liveshare.you_are_host_text'))}</span></div></div>`;
  }
  const on = ['on_air', 'paused', 'connecting', 'joining', 'waiting_host', 'needs_tap'].includes(listenState);
  return `<div class="ls-player ${listenState === 'on_air' ? 'is-on' : ''}">
      <button type="button" class="ls-play" id="ls-play" aria-pressed="${on}" aria-label="${esc(t(on ? 'liveshare.stop_listening' : 'liveshare.listen'))}">
        ${icon(on ? 'square' : 'headphones')}
      </button>
      <div class="flex-1 min-w-0">
        <strong>${esc(t(on ? 'liveshare.stop_listening' : 'liveshare.listen'))}</strong>
        <span id="ls-state">${esc(stateText())}</span>
      </div>
      <div class="ls-eq ${listenState === 'on_air' ? 'is-on' : ''}" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div>
      <span class="badge badge-outline" title="${esc(t('liveshare.listeners_hint', { max: detail.max_listeners }))}">${icon('users')} ${detail.listeners || 0}/${detail.max_listeners}</span>
    </div>`;
}

function transcriptHtml() {
  const segs = (detail.segments || []).filter((s) => s.transcript);
  const start = new Date(detail.started_at).getTime();
  const body = segs.length
    ? segs.map((s) => {
      const off = Math.max(0, Math.round((new Date(s.created_at).getTime() - start) / 1000) - (s.duration || 0));
      return `<p class="ls-line"><span class="ls-stamp">${esc(formatDuration(off))}</span><span>${esc(s.transcript)}</span></p>`;
    }).join('')
    : `<p class="muted text-sm" id="ls-tr-empty">${esc(t(detail.status === 'live' ? 'liveshare.transcript_wait' : 'liveshare.transcript_none'))}</p>`;
  return `${body}${detail.status === 'live' ? `<p class="ls-line is-interim" id="ls-interim" ${interim ? '' : 'hidden'}><span class="ls-stamp">${icon('mic')}</span><span>${esc(interim)}</span></p>` : ''}`;
}

function recordingsHtml() {
  const segs = (detail.segments || []).filter((s) => s.path);
  if (!segs.length) return `<p class="muted text-sm">${esc(t(detail.status === 'live' ? 'liveshare.recording_wait' : 'liveshare.recording_none'))}</p>`;
  const total = segs.reduce((a, s) => a + (s.duration || 0), 0);
  return `<div class="row-between mb-3"><span class="text-sm muted">${esc(t('liveshare.segments', { count: segs.length }))} · ${esc(formatDuration(total))}</span>
      <button type="button" class="btn btn-sm btn-primary" id="ls-play-all">${icon('play')}<span>${esc(t('liveshare.play_all'))}</span></button></div>
    <div class="ls-recs">${segs.map((s, i) => `
      <div class="ls-rec" data-idx="${s.idx}">
        <span class="ls-rec-n">${i + 1}</span>
        <audio controls preload="none" data-path="${esc(s.path)}"></audio>
        <span class="text-xs muted">${esc(formatDuration(s.duration || 0))}</span>
      </div>`).join('')}</div>`;
}

function render() {
  const d = detail;
  const live = d.status === 'live';
  root.innerHTML = `
    <a class="btn btn-ghost btn-sm mb-3" href="${appUrl('pages/live-listen.html')}">${icon('arrow-left')}<span>${esc(t('liveshare.all_sessions'))}</span></a>
    <section class="ls-hero ${live ? 'is-live' : ''}">
      <div class="ls-hero-top">
        ${live ? `<span class="ls-badge is-live"><span class="ls-live-dot"></span>${esc(t('liveshare.badge_live'))}</span>`
              : `<span class="ls-badge">${icon('archive')} ${esc(t('liveshare.badge_recorded'))}</span>`}
        <span class="text-xs">${esc(formatDate(d.started_at))} · ${esc(shortTime(d.started_at))}${d.ended_at ? ` – ${esc(shortTime(d.ended_at))}` : ''}</span>
      </div>
      <h1>${esc(d.title)}</h1>
      ${d.course_name ? `<p class="ls-course">${icon('book-open')} ${esc(d.course_name)}</p>` : ''}
      <div class="ls-host-card">
        ${personAvatar(d.host || {})}
        <div class="min-w-0"><strong class="truncate">${esc(d.host?.full_name || t('common.student'))}${d.is_host ? ` <span class="muted">(${esc(t('network.you'))})</span>` : ''}</strong>
          <div class="nw-chips">${chipsFor(d.host || {})}</div></div>
      </div>
      ${(d.groups || []).length ? `<div class="ls-groups">${d.groups.map((g) => `<a class="ls-chip" href="${appUrl(`pages/group.html?id=${encodeURIComponent(g.id)}`)}">${icon(g.kind === 'direct' ? 'message-circle' : 'users')} ${esc(g.kind === 'direct' ? t('liveshare.private_share') : groupDisplayName(g))}</a>`).join('')}</div>` : ''}
    </section>

    <div id="ls-player-wrap">${playerHtml()}</div>

    <div class="ls-grid">
      <section class="card ls-transcript-card">
        <div class="row-between mb-3">
          <h2 class="card-title mb-0">${icon('captions')} ${esc(t('liveshare.transcript'))}</h2>
          <div class="row" style="gap:6px">
            <button type="button" class="btn btn-xs btn-secondary" id="ls-dl" ${d.transcript ? '' : 'disabled'}>${icon('download')}<span>${esc(t('liveshare.download'))}</span></button>
            <button type="button" class="btn btn-xs btn-primary" id="ls-save" ${d.transcript && !d.is_host && d.status === 'ended' ? '' : 'disabled'}>${icon('file-plus')}<span>${esc(t('liveshare.save_note'))}</span></button>
          </div>
        </div>
        <div class="ls-transcript" id="ls-transcript">${transcriptHtml()}</div>
      </section>
      <aside class="stack">
        <section class="card">
          <h2 class="card-title">${icon('audio-lines')} ${esc(t('liveshare.recording'))}</h2>
          <div id="ls-recordings">${recordingsHtml()}</div>
        </section>
        ${d.note_id ? `<section class="card ls-note-card">
          <span class="gp-share-icon is-note">${icon('file-text')}</span>
          <div class="flex-1 min-w-0"><strong>${esc(t('liveshare.note_ready'))}</strong><span class="text-xs muted">${esc(t('liveshare.note_ready_text'))}</span></div>
          <a class="btn btn-sm btn-secondary" href="${appUrl(`pages/note-view.html?id=${encodeURIComponent(d.note_id)}`)}">${esc(t('common.open'))}</a>
        </section>` : ''}
      </aside>
    </div>`;
  icons(root);
  bind();
  scrollTranscript();
}

function renderPlayer() {
  const wrap = document.getElementById('ls-player-wrap');
  if (!wrap || !detail) return;
  wrap.innerHTML = playerHtml();
  icons(wrap);
  wrap.querySelector('#ls-play')?.addEventListener('click', togglePlay);
}

function renderTranscript() {
  const el = document.getElementById('ls-transcript');
  if (!el) return;
  const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
  el.innerHTML = transcriptHtml();
  icons(el);
  if (atBottom) scrollTranscript();
  const has = !!detail.transcript;
  document.getElementById('ls-dl').disabled = !has;
  document.getElementById('ls-save').disabled = !has || detail.is_host || detail.status !== 'ended';
}

function renderRecordings() {
  const el = document.getElementById('ls-recordings');
  if (!el) return;
  const playing = [...el.querySelectorAll('audio')].some((a) => !a.paused);
  if (playing) return;
  el.innerHTML = recordingsHtml();
  icons(el);
  bindRecordings();
}

function scrollTranscript() {
  const el = document.getElementById('ls-transcript');
  if (el) el.scrollTop = el.scrollHeight;
}

async function signedUrl(path) {
  if (signed.has(path)) return signed.get(path);
  const { data, error } = await db.storage.from(AUDIO_BUCKET).createSignedUrl(path, 3600);
  if (error) throw error;
  signed.set(path, data.signedUrl);
  return data.signedUrl;
}

function bindRecordings() {
  const audios = [...document.querySelectorAll('#ls-recordings audio')];
  audios.forEach((a, i) => {
    a.addEventListener('play', async () => {
      audios.forEach((o) => { if (o !== a) o.pause(); });
    });
    const ensure = async () => {
      if (a.src) return;
      try { a.src = await signedUrl(a.dataset.path); } catch (err) { fail(err); }
    };
    a.addEventListener('pointerdown', ensure, { once: true });
    a.addEventListener('focus', ensure, { once: true });
    a.addEventListener('ended', async () => {
      if (!a.dataset.chain) return;
      const next = audios[i + 1];
      if (!next) return;
      next.dataset.chain = '1';
      await (async () => { if (!next.src) next.src = await signedUrl(next.dataset.path); })().catch(fail);
      next.play().catch(() => {});
    });
  });
  document.getElementById('ls-play-all')?.addEventListener('click', async () => {
    const first = audios[0];
    if (!first) return;
    audios.forEach((a) => { a.dataset.chain = '1'; });
    try {
      if (!first.src) first.src = await signedUrl(first.dataset.path);
      first.currentTime = 0;
      await first.play();
    } catch (err) { fail(err); }
  });
}

function bind() {
  document.getElementById('ls-play')?.addEventListener('click', togglePlay);
  bindRecordings();
  document.getElementById('ls-dl')?.addEventListener('click', () => {
    const text = `${detail.title}\n${detail.host?.full_name || ''} — ${formatDate(detail.started_at)}\n\n${detail.transcript || ''}\n`;
    downloadBlob(new Blob([text], { type: 'text/plain;charset=utf-8' }), safeFilename(detail.title, 'txt'));
  });
  document.getElementById('ls-save')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    setLoading(btn, true);
    try {
      const clientId = `live-${sessionId}`;
      const { data: existing } = await db.from('pran_not_notes').select('id')
        .eq('user_id', me.id).eq('client_id', clientId).maybeSingle();
      if (existing) {
        location.href = appUrl(`pages/note-view.html?id=${existing.id}`);
        return;
      }
      const fresh = await loadDetail();
      renderTranscript();
      const text = fresh.transcript || '';
      const html = `<h2>${esc(detail.title)}</h2><p><em>${esc(t('liveshare.note_from', { name: detail.host?.full_name || '' }))} — ${esc(formatDate(detail.started_at))}</em></p>${text.split(/\n{2,}/).map((p) => `<p>${esc(p)}</p>`).join('')}`;
      const { data, error } = await db.from('pran_not_notes').insert({
        user_id: me.id, client_id: clientId, title: detail.title, content_html: html, content_text: text,
        raw_text: text, language: 'mix', capture_mode: 'audio', status: 'ready',
        live_started_at: detail.started_at, live_ended_at: detail.ended_at,
      }).select('id').single();
      if (error) throw error;
      toast(t('liveshare.saved_note'), 'success', {
        action: { label: t('common.open'), onClick: () => { location.href = appUrl(`pages/note-view.html?id=${data.id}`); } },
      });
    } catch (err) {
      fail(err);
    } finally {
      setLoading(btn, false);
    }
  });
}

/* ------------------------------------------------------------------
   Koute an dirèk
   ------------------------------------------------------------------ */
function setState(s) {
  listenState = s;
  renderPlayer();
}

async function joinBeat() {
  const { data, error } = await db.rpc('pran_not_live_join', { p_session: sessionId });
  if (error) throw error;
  if (!data?.ok) {
    if (data?.reason === 'full') { await rtc?.stopListening(); setState('full'); }
    if (data?.reason === 'ended') { await stopListening(false); await refresh(); }
    return false;
  }
  if (typeof data.listeners === 'number') detail.listeners = data.listeners;
  return true;
}

async function togglePlay() {
  if (['idle', 'full', 'failed'].includes(listenState)) {
    setState('joining');
    try {
      // debloke odyo sou iOS/Android : jwe nan menm jès itilizatè a
      audioEl.muted = false;
      audioEl.play().catch(() => {});
      const ok = await joinBeat();
      if (!ok) return;
      await rtc.listen();
      clearInterval(joinTimer);
      joinTimer = setInterval(() => { joinBeat().catch(() => {}); }, 25000);
    } catch (err) {
      setState('idle');
      fail(err);
    }
  } else if (listenState === 'needs_tap') {
    audioEl.play().then(() => setState('on_air')).catch(() => {});
  } else {
    await stopListening(true);
  }
}

async function stopListening(rerender = true) {
  clearInterval(joinTimer);
  joinTimer = null;
  await rtc?.stopListening();
  db.rpc('pran_not_live_leave', { p_session: sessionId }).then(() => {});
  listenState = 'idle';
  if (rerender) renderPlayer();
}

async function refresh() {
  try {
    const wasLive = detail?.status === 'live';
    await loadDetail();
    if (wasLive && detail.status !== 'live') { render(); return; }
    renderPlayer();
    renderTranscript();
    renderRecordings();
  } catch { /* ignore */ }
}

async function openSession() {
  try {
    await loadDetail();
  } catch (err) {
    root.innerHTML = isMissingNetwork(err)
      ? emptyState({ icon: 'database', title: t('liveshare.setup_sql') })
      : emptyState({ icon: 'lock', title: t('liveshare.not_found'), text: t('liveshare.not_found_text'),
        action: `<a class="btn btn-secondary" href="${appUrl('pages/live-listen.html')}">${esc(t('liveshare.all_sessions'))}</a>` });
    icons(root);
    return;
  }
  render();
  pageEnter();
  if (detail.status !== 'live') return;

  rtc = new LiveListener({
    sessionId,
    me: { id: me.id, name: me.name },
    hostId: detail.host_id || detail.host?.id || null,
    audioEl,
    onState: (s) => setState(s),
    onTranscript: ({ idx, text, at }) => {
      if (!text) return;
      const segs = detail.segments || (detail.segments = []);
      const cur = segs.find((x) => x.idx === idx);
      if (cur) cur.transcript = text;
      else segs.push({ idx, transcript: text, created_at: at || new Date().toISOString(), duration: 0 });
      detail.transcript = `${detail.transcript ? `${detail.transcript}\n\n` : ''}${text}`;
      interim = '';
      renderTranscript();
    },
    onInterim: (text) => {
      interim = text;
      const el = document.getElementById('ls-interim');
      if (!el) return;
      el.hidden = !text;
      el.lastElementChild.textContent = text;
      scrollTranscript();
    },
    onEnded: async () => {
      clearInterval(joinTimer);
      listenState = 'idle';
      await refresh();
      toast(t('liveshare.host_ended'), 'info');
    },
  });
  try { await rtc.open(); } catch (err) { console.warn('[live-listen] realtime', err); }
  pollTimer = setInterval(() => { if (!document.hidden) refresh(); }, 30000);
}

(async () => {
  const auth = await requireAuth();
  if (!auth) return;
  me = { id: auth.user.id, name: auth.profile?.full_name || '' };
  await initAppChrome({ profile: auth.profile, user: auth.user, active: 'network' });
  sessionId = getParam('s');
  if (sessionId && isUuid(sessionId)) await openSession();
  else await renderList();
  window.addEventListener('pagehide', () => {
    if (joinTimer) db.rpc('pran_not_live_leave', { p_session: sessionId }).then(() => {});
    rtc?.close();
    clearInterval(pollTimer);
  });
})();
