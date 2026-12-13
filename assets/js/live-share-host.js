/* =====================================================================
   PRAN NÒT - live-share-host.js
   Bouton "Pataje an dirèk" nan paj Kou an dirèk :
   chwazi gwoup / etidyan konekte, kreye sesyon an, voye odyo a (WebRTC),
   transkripsyon an ak segman anrejistreman yo pou moun ki pa t la.
   ===================================================================== */
import { t } from './i18n.js';
import { icons, icon, esc, toast, setLoading, openModal, confirmDialog, debounce } from './utils.js';
import { personAvatar, groupAvatar, groupDisplayName, kindLabel, facultyName, rpcErrorMessage, isMissingNetwork } from './network-common.js';
import { LiveHost, MAX_LISTENERS } from './live-rtc.js';

const AUDIO_BUCKET = 'pran-not-live-audio';
const MAX_TARGETS = 12;

export function createLiveShare({ me, panelEl, buttonEl, getDefaults, cutSegment }) {
  const db = window.db;
  let session = null; // { id, title }
  let host = null;
  let stream = null;
  let current = null; // { id, startedAt, endedAt, idx, pending }
  let heartbeat = null;
  let listeners = [];
  const pushInterim = debounce((text) => host?.pushInterim(text), 700);

  function renderPanel() {
    if (!panelEl) return;
    panelEl.hidden = !session;
    buttonEl?.classList.toggle('is-live', !!session);
    if (!session) { panelEl.innerHTML = ''; return; }
    const link = new URL(`pages/live-listen.html?s=${session.id}`, document.baseURI.replace(/pages\/.*$/, '')).href;
    const connected = listeners.filter((l) => l.state === 'connected');
    panelEl.innerHTML = `
      <div class="ls-host">
        <div class="ls-host-head">
          <span class="ls-live-dot" aria-hidden="true"></span>
          <div class="flex-1 min-w-0">
            <strong class="truncate">${esc(t('liveshare.sharing_now'))}</strong>
            <span class="text-xs muted truncate">${esc(session.title)} · ${esc(session.targets.join(', '))}</span>
          </div>
          <span class="badge ${connected.length >= MAX_LISTENERS ? 'badge-warning' : 'badge-outline'}">${icon('headphones')} ${connected.length}/${MAX_LISTENERS}</span>
        </div>
        ${!stream ? `<div class="ls-host-hint">${icon('mic-off')}<span>${esc(t('liveshare.host_mic_off'))}</span></div>` : ''}
        <div class="ls-host-listeners">${listeners.length
          ? listeners.map((l) => `<span class="ls-chip ${l.state === 'connected' ? 'is-on' : ''}">${esc(l.name || t('common.student'))}</span>`).join('')
          : `<span class="text-xs muted">${esc(t('liveshare.no_listeners'))}</span>`}</div>
        <div class="row-wrap">
          <button type="button" class="btn btn-xs btn-secondary" data-ls-copy>${icon('link')}<span>${esc(t('liveshare.copy_link'))}</span></button>
          <a class="btn btn-xs btn-ghost" href="${esc(link)}" target="_blank" rel="noopener">${icon('external-link')}<span>${esc(t('liveshare.open_page'))}</span></a>
          <button type="button" class="btn btn-xs btn-ghost text-error" data-ls-stop>${icon('radio-tower')}<span>${esc(t('liveshare.stop'))}</span></button>
        </div>
      </div>`;
    icons(panelEl);
    panelEl.querySelector('[data-ls-copy]').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(link); toast(t('common.copied'), 'success'); } catch { toast(link, 'info'); }
    });
    panelEl.querySelector('[data-ls-stop]').addEventListener('click', async () => {
      const ok = await confirmDialog({ title: t('liveshare.stop'), message: t('liveshare.stop_confirm'), confirmLabel: t('liveshare.stop') });
      if (ok) end(null);
    });
  }

  async function begin({ title, course, groups, users, labels }) {
    const { data, error } = await db.rpc('pran_not_live_start', {
      p_title: title, p_course: course || null, p_groups: groups, p_users: users,
    });
    if (error) throw error;
    session = { id: data, title, targets: labels };
    current = { id: data, startedAt: Date.now(), endedAt: null, idx: 0, pending: 0 };
    listeners = [];
    host = new LiveHost({
      sessionId: data,
      me: { id: me.id, name: me.name },
      onListeners: (list) => { listeners = list; renderPanel(); },
    });
    await host.start();
    host.setStream(stream);
    clearInterval(heartbeat);
    heartbeat = setInterval(() => { db.rpc('pran_not_live_heartbeat', { p_session: data }).then(() => {}); }, 60000);
    renderPanel();
    cutSegment?.();
  }

  async function openStartModal() {
    if (session) { panelEl?.scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    const defaults = getDefaults?.() || {};
    const m = openModal({
      title: t('liveshare.start_title'),
      size: 'lg',
      body: `
        <div class="ls-intro">${icon('radio')}<p>${esc(t('liveshare.start_intro', { max: MAX_LISTENERS }))}</p></div>
        <div class="field"><label for="ls-title">${esc(t('liveshare.session_title'))}</label>
          <input class="input" id="ls-title" maxlength="160" value="${esc(defaults.title || '')}"></div>
        <div class="input-group mb-3">${icon('search')}<input type="search" class="input" id="ls-q" placeholder="${esc(t('common.search'))}"></div>
        <div class="sh-list ls-targets" id="ls-list"><div class="skeleton" style="height:56px;border-radius:12px"></div></div>
        <p class="text-xs muted mt-2" id="ls-count"></p>`,
      footer: `<button type="button" class="btn btn-secondary" data-close>${esc(t('common.cancel'))}</button>
               <button type="button" class="btn btn-primary" id="ls-ok" disabled>${icon('radio-tower')}<span>${esc(t('liveshare.start_btn'))}</span></button>`,
    });
    icons(m.el);
    const listEl = m.el.querySelector('#ls-list');
    const okBtn = m.el.querySelector('#ls-ok');
    const picked = new Map();
    let rows = [];

    const update = () => {
      okBtn.disabled = !picked.size || !m.el.querySelector('#ls-title').value.trim();
      m.el.querySelector('#ls-count').textContent = picked.size ? t('liveshare.selected', { n: picked.size, max: MAX_TARGETS }) : '';
    };
    const draw = () => {
      const q = m.el.querySelector('#ls-q').value.trim().toLowerCase();
      const vis = rows.filter((r) => !q || r.label.toLowerCase().includes(q));
      if (!vis.length) { listEl.innerHTML = `<p class="muted text-sm">${esc(t('liveshare.no_targets'))}</p>`; return; }
      let last = '';
      listEl.innerHTML = vis.map((r) => {
        const head = r.section !== last ? `<div class="ls-section">${esc(t(r.section))}</div>` : '';
        last = r.section;
        return `${head}<label class="sh-item">
          <input type="checkbox" value="${esc(r.key)}" ${picked.has(r.key) ? 'checked' : ''}>
          ${r.avatar}
          <span class="flex-1 min-w-0"><strong class="truncate">${esc(r.label)}</strong><span class="text-xs muted truncate">${esc(r.sub)}</span></span>
        </label>`;
      }).join('');
      icons(listEl);
      listEl.querySelectorAll('input[type="checkbox"]').forEach((cb) => cb.addEventListener('change', () => {
        const r = rows.find((x) => x.key === cb.value);
        if (cb.checked) {
          if (picked.size >= MAX_TARGETS) { cb.checked = false; toast(t('liveshare.too_many', { max: MAX_TARGETS }), 'warning'); return; }
          picked.set(r.key, r);
        } else picked.delete(r.key);
        update();
      }));
    };

    try {
      const [{ data: groups, error: e1 }, { data: conns, error: e2 }] = await Promise.all([
        db.rpc('pran_not_my_groups'), db.rpc('pran_not_my_connections'),
      ]);
      if (e1 || e2) throw e1 || e2;
      const dmPeers = new Set();
      (groups || []).forEach((g) => { if (g.kind === 'direct' && g.peer?.id) dmPeers.add(g.peer.id); });
      rows = [
        ...(groups || []).filter((g) => g.kind !== 'direct').map((g) => ({
          key: `g:${g.id}`, id: g.id, type: 'group', section: 'liveshare.section_groups',
          label: groupDisplayName(g), sub: `${kindLabel(g.kind)} · ${t('network.students_count', { count: g.member_count || 0 })}`,
          avatar: groupAvatar(g, 'sm'),
        })),
        ...((conns?.connected) || []).map((p) => ({
          key: `u:${p.id}`, id: p.id, type: 'user', section: 'liveshare.section_people',
          label: p.full_name || t('common.student'), sub: [facultyName(p), p.university_short].filter(Boolean).join(' · '),
          avatar: personAvatar(p, 'sm'),
        })),
      ];
      draw();
    } catch (err) {
      listEl.innerHTML = `<p class="muted text-sm">${esc(isMissingNetwork(err) ? t('liveshare.setup_sql') : rpcErrorMessage(err))}</p>`;
    }
    m.el.querySelector('#ls-q').addEventListener('input', debounce(draw, 120));
    m.el.querySelector('#ls-title').addEventListener('input', update);
    okBtn.addEventListener('click', async () => {
      setLoading(okBtn, true);
      const sel = [...picked.values()];
      try {
        await begin({
          title: m.el.querySelector('#ls-title').value.trim(),
          course: defaults.course,
          groups: sel.filter((r) => r.type === 'group').map((r) => r.id),
          users: sel.filter((r) => r.type === 'user').map((r) => r.id),
          labels: sel.map((r) => r.label),
        });
        m.close();
        toast(t('liveshare.started'), 'success');
      } catch (err) {
        setLoading(okBtn, false);
        toast(isMissingNetwork(err) ? t('liveshare.setup_sql') : rpcErrorMessage(err), 'error');
      }
    });
    update();
  }

  function setStream(s) {
    stream = s || null;
    host?.setStream(stream);
    if (session) renderPanel();
  }

  const uploads = new Set();

  // Yon segman pataje sèlman si anrejistreman l te kòmanse pandan pataj la.
  function claim(segmentStartedAt) {
    const h = current;
    if (!h || !segmentStartedAt || segmentStartedAt < h.startedAt) return null;
    if (h.endedAt && segmentStartedAt >= h.endedAt) return null;
    h.pending++;
    return h;
  }

  function release(h) {
    if (h) h.pending = Math.max(0, h.pending - 1);
  }

  function pushSegment(h, seg) {
    if (!h) return Promise.resolve();
    const job = uploadSegment(h, seg).finally(() => { release(h); uploads.delete(job); });
    uploads.add(job);
    return job;
  }

  async function waitForSegments(h, ms) {
    const until = Date.now() + ms;
    while (h.pending > 0 && Date.now() < until) await new Promise((r) => setTimeout(r, 300));
    await Promise.allSettled([...uploads]);
  }

  async function uploadSegment(h, { blob, mime, duration, text }) {
    const id = h.id;
    const idx = h.idx++;
    const clean = String(text || '').trim();
    if (clean && h === current && !h.endedAt) host?.pushTranscript({ idx, text: clean, at: new Date().toISOString() });
    let path = null;
    if (blob && blob.size > 400) {
      const ext = (mime || '').includes('mp4') ? 'mp4' : (mime || '').includes('ogg') ? 'ogg' : 'webm';
      const p = `${id}/${String(idx).padStart(4, '0')}.${ext}`;
      const { error } = await db.storage.from(AUDIO_BUCKET).upload(p, blob, { contentType: (mime || 'audio/webm').split(';')[0], upsert: true });
      if (!error) path = p;
      else console.warn('[live-share] upload', error.message);
    }
    const { error } = await db.rpc('pran_not_live_append', {
      p_session: id, p_idx: idx, p_text: clean || null, p_path: path, p_mime: path ? (mime || '').split(';')[0] : null,
      p_duration: duration ? Math.round(duration) : null,
    });
    if (error) console.warn('[live-share] append', error.message);
  }

  async function end(noteId) {
    if (!session) return;
    const h = current;
    const id = session.id;
    h.endedAt = Date.now();
    const cut = cutSegment?.();
    clearInterval(heartbeat);
    heartbeat = null;
    try { await host?.stop(); } catch { /* ignore */ }
    host = null;
    session = null;
    listeners = [];
    renderPanel();
    try { await cut; } catch { /* ignore */ }
    await waitForSegments(h, 90000);
    const { error } = await db.rpc('pran_not_live_end', { p_session: id, p_note: noteId || null });
    if (error) console.warn('[live-share] end', error.message);
    else toast(t(noteId ? 'liveshare.ended_with_note' : 'liveshare.ended'), 'info');
  }

  buttonEl?.addEventListener('click', openStartModal);
  window.addEventListener('pagehide', () => { host?.send('state', { on_air: false }); });

  return {
    openStartModal,
    setStream,
    claim,
    release,
    pushSegment,
    interim: (text) => { if (session) pushInterim(text); },
    end,
    get active() { return !!session; },
  };
}
