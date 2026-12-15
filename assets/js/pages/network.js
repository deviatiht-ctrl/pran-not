/* =====================================================================
   PRAN NÒT - pages/network.js
   Rezo etidyan : kominote fakilte / inivèsite, gwoup, etidyan, demann.
   ===================================================================== */
import '../supabase.js';
import { requireAuth, appUrl } from '../auth.js';
import { initAppChrome } from '../navbar.js';
import { t, getLang } from '../i18n.js';
import {
  icons, icon, esc, toast, handleError, setLoading, pageEnter, animateIn, emptyState, errorState,
  debounce, openModal, skeletonList, skeletonCards,
} from '../utils.js';
import {
  personAvatar, groupAvatar, groupDisplayName, chipsFor, facultyName, hueStyle, kindLabel, policyLabel,
  shortTime, rpcErrorMessage, isMissingNetwork,
} from '../network-common.js';

const db = window.db;
const TABS = ['groups', 'discover', 'people', 'requests'];
const PAGE = 24;

let me = null;
let profile = null;
let overview = null;
let myGroups = [];
let people = [];
let peopleOffset = 0;
let peopleDone = false;

function fail(err) {
  const msg = rpcErrorMessage(err);
  if (msg) toast(msg, 'error');
  else handleError(err);
}

function groupHref(id) {
  return appUrl(`pages/group.html?id=${encodeURIComponent(id)}`);
}

/* ------------------------------------------------------------------
   Hero
   ------------------------------------------------------------------ */
function renderHero() {
  const box = document.getElementById('nw-hero');
  const card = overview?.me || {};
  const facultiesWithStudents = (overview?.faculties || []).filter((f) => f.students > 0).length;
  const unis = (overview?.universities || []).filter((u) => u.students > 0).length;
  const visible = profile?.network_visible !== false;
  box.innerHTML = `
    <div class="nw-hero-main">
      <span class="eyebrow nw-hero-eyebrow">${icon('waypoints')}<span>${esc(t('network.eyebrow'))}</span></span>
      <h1>${esc(t('network.title'))}</h1>
      <p>${esc(t('network.sub'))}</p>
      <div class="nw-hero-actions">
        <button type="button" class="btn btn-primary" id="nw-create">${icon('plus')}<span>${esc(t('network.create_group'))}</span></button>
        <a class="btn nw-btn-glass" href="#people" data-tab-link="people">${icon('user-search')}<span>${esc(t('network.find_students'))}</span></a>
      </div>
    </div>
    <aside class="nw-me">
      <div class="row gap-3">
        ${personAvatar({ ...card, full_name: card.full_name || profile?.full_name, avatar_url: card.avatar_url || profile?.avatar_url }, 'lg')}
        <div class="min-w-0">
          <div class="nw-me-name truncate">${esc(card.full_name || profile?.full_name || t('common.student'))}</div>
          <div class="nw-chips">${chipsFor(card)}</div>
        </div>
      </div>
      ${card.university_id ? '' : `<a class="nw-me-warn" href="${appUrl('pages/profile.html')}">${icon('alert-triangle')}<span>${esc(t('network.pick_university'))}</span></a>`}
      <div class="nw-stats">
        <div><strong>${Number(overview?.students || 0)}</strong><span>${esc(t('network.stat_students'))}</span></div>
        <div><strong>${facultiesWithStudents}</strong><span>${esc(t('network.stat_faculties'))}</span></div>
        <div><strong>${unis}</strong><span>${esc(t('network.stat_universities'))}</span></div>
        <div><strong>${myGroups.filter((g) => g.kind !== 'direct').length}</strong><span>${esc(t('network.stat_groups'))}</span></div>
      </div>
      <label class="switch nw-visible">
        <input type="checkbox" id="nw-visible" ${visible ? 'checked' : ''}>
        <span class="switch-track"></span>
        <span class="text-sm">${esc(t('network.visible_label'))}</span>
      </label>
    </aside>`;
  icons(box);
  box.querySelector('#nw-create').addEventListener('click', openCreateGroup);
  box.querySelector('#nw-visible').addEventListener('change', async (e) => {
    const value = e.target.checked;
    const { error } = await db.from('pran_not_profiles').update({ network_visible: value }).eq('id', me.id);
    if (error) { e.target.checked = !value; fail(error); return; }
    profile.network_visible = value;
    toast(t(value ? 'network.visible_on' : 'network.visible_off'), 'success');
  });
}

function renderBadges() {
  const n = Number(overview?.incoming_requests || 0) + Number(overview?.incoming_connections || 0);
  const b = document.getElementById('nw-req-count');
  b.textContent = n > 99 ? '99+' : String(n);
  b.hidden = !n;
  const unread = myGroups.reduce((s, g) => s + Number(g.unread || 0), 0);
  const u = document.getElementById('nw-unread-count');
  u.textContent = unread > 99 ? '99+' : String(unread);
  u.hidden = !unread;
}

/* ------------------------------------------------------------------
   Gwoup mwen yo
   ------------------------------------------------------------------ */
function convRow(g) {
  const last = g.last_message;
  let preview = t('network.no_messages');
  if (last) {
    const who = last.mine ? t('network.you') : (g.kind === 'direct' ? '' : (last.author || '').split(' ')[0]);
    const body = last.kind === 'share' ? `📎 ${last.body}` : last.kind === 'file' ? `📄 ${last.body}` : last.kind === 'course' ? `📘 ${last.body}` : last.body;
    preview = `${who ? `${who}: ` : ''}${body}`;
  }
  const meta = g.kind === 'direct' ? (g.peer ? facultyName(g.peer) : '') : `${kindLabel(g.kind)} · ${t('network.members', { count: g.member_count })}`;
  return `
    <a class="nw-conv ${g.unread > 0 ? 'is-unread' : ''}" href="${groupHref(g.id)}">
      ${groupAvatar(g)}
      <span class="nw-conv-body">
        <span class="nw-conv-top">
          <span class="nw-conv-name truncate">${esc(groupDisplayName(g))}</span>
          <span class="nw-conv-time">${esc(shortTime(g.last_message_at || g.joined_at))}</span>
        </span>
        <span class="nw-conv-meta truncate">${esc(meta)}</span>
        <span class="nw-conv-bottom">
          <span class="nw-conv-preview truncate">${esc(preview)}</span>
          ${g.unread > 0 ? `<span class="nw-unread">${g.unread > 99 ? '99+' : g.unread}</span>` : ''}
        </span>
      </span>
    </a>`;
}

function renderGroups() {
  const box = document.getElementById('nw-groups-list');
  const q = document.getElementById('nw-groups-search').value.trim().toLowerCase();
  const list = myGroups.filter((g) => !q || groupDisplayName(g).toLowerCase().includes(q));
  if (!myGroups.length) {
    box.innerHTML = emptyState({
      icon: 'users', title: t('network.empty_groups'), text: t('network.empty_groups_text'),
      action: `<button type="button" class="btn btn-primary" data-act="create">${icon('plus')}<span>${esc(t('network.create_group'))}</span></button>
               <a class="btn btn-secondary" href="#discover" data-tab-link="discover">${icon('compass')}<span>${esc(t('network.tab_discover'))}</span></a>`,
    });
    icons(box);
    box.querySelector('[data-act="create"]')?.addEventListener('click', openCreateGroup);
    return;
  }
  const sections = [
    { key: 'communities', items: list.filter((g) => ['faculty', 'university', 'unifac'].includes(g.kind)), ic: 'landmark' },
    { key: 'my_groups', items: list.filter((g) => g.kind === 'custom'), ic: 'users' },
    { key: 'direct', items: list.filter((g) => g.kind === 'direct'), ic: 'message-circle' },
  ].filter((s) => s.items.length);
  box.innerHTML = sections.length ? sections.map((s) => `
    <section class="nw-section">
      <h2 class="nw-section-title">${icon(s.ic)}<span>${esc(t(`network.section_${s.key}`))}</span><span class="nw-count">${s.items.length}</span></h2>
      <div class="nw-conv-list">${s.items.map(convRow).join('')}</div>
    </section>`).join('') : `<p class="muted text-sm">${esc(t('network.no_results'))}</p>`;
  icons(box);
  animateIn(box.querySelectorAll('.nw-conv'), { stagger: 0.02 });
}

async function loadMyGroups() {
  const { data, error } = await db.rpc('pran_not_my_groups');
  if (error) throw error;
  myGroups = data || [];
  renderGroups();
  renderBadges();
}

/* ------------------------------------------------------------------
   Dekouvri : fakilte, inivèsite, gwoup piblik
   ------------------------------------------------------------------ */
function communityCard(c, type) {
  const short = String(c.short_name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const full = String(c.name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const repeatsName = type === 'university' && short && full.startsWith(short);
  const name = type === 'faculty' ? facultyName(c) : (repeatsName ? c.name : c.short_name);
  const sub = type === 'faculty' || repeatsName ? '' : c.name;
  const key = type === 'faculty' ? c.id : c.id;
  let action;
  if (!c.group_id) action = `<span class="nw-muted-pill">${esc(t('network.no_students_yet'))}</span>`;
  else if (c.is_member) action = `<a class="btn btn-sm btn-secondary" href="${groupHref(c.group_id)}">${icon('message-circle')}<span>${esc(t('common.open'))}</span></a>`;
  else action = `<button type="button" class="btn btn-sm btn-dark" data-join-open="${esc(c.group_id)}">${icon('log-in')}<span>${esc(t('network.join'))}</span></button>`;
  return `
    <article class="nw-community ${type === 'faculty' ? 'is-faculty' : 'is-university'} ${c.is_member ? 'is-member' : ''}" style="${hueStyle(key)}">
      <span class="nw-community-icon">${icon(type === 'faculty' ? c.icon || 'graduation-cap' : 'landmark')}</span>
      <div class="nw-community-body">
        <h3 class="truncate" title="${esc(sub || name)}">${esc(name)}</h3>
        ${sub ? `<p class="truncate" title="${esc(sub)}">${esc(sub)}</p>` : ''}
        <span class="nw-community-count">${icon('users')}<span>${esc(t('network.students_count', { count: c.students }))}</span></span>
      </div>
      <div class="nw-community-foot">
        ${c.is_member ? `<span class="nw-member-tag">${icon('check')}<span>${esc(t('network.you_are_in'))}</span></span>` : '<span></span>'}
        ${action}
      </div>
      ${c.students > 0 ? `<button type="button" class="nw-community-link" data-browse-${type}="${esc(c.id)}" aria-label="${esc(t('network.see_students'))}: ${esc(name)}">${esc(t('network.see_students'))} ${icon('arrow-right')}</button>` : ''}
    </article>`;
}

function renderCommunities() {
  const fac = document.getElementById('nw-faculties');
  const uni = document.getElementById('nw-universities');
  const faculties = overview?.faculties || [];
  const query = (document.getElementById('nw-universities-search')?.value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const universities = (overview?.universities || []).filter((u) =>
    !query || [u.short_name, u.name, u.city].filter(Boolean).some((value) =>
      String(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().includes(query)));
  fac.innerHTML = faculties.map((f) => communityCard(f, 'faculty')).join('');
  uni.innerHTML = universities.length
    ? universities.map((u) => communityCard(u, 'university')).join('')
    : emptyState({ icon: 'search', title: t('network.no_universities_match'), text: '' });
  icons(fac); icons(uni);
}

async function loadLiveStrip() {
  const el = document.getElementById('nw-live-strip');
  if (!el) return;
  const { data, error } = await db.rpc('pran_not_live_shared_with_me', { p_limit: 20 });
  if (error || !data?.length) { el.innerHTML = ''; return; }
  const live = data.filter((s) => s.status === 'live' && !s.is_host);
  el.innerHTML = `<div class="ls-strip">
    ${live.map((s) => `<a class="ls-strip-item" href="${appUrl(`pages/live-listen.html?s=${encodeURIComponent(s.id)}`)}">
      <span class="ls-live-dot" aria-hidden="true"></span>
      <span class="min-w-0 flex-1"><strong class="truncate">${esc(s.title)}</strong>
        <span class="text-xs muted truncate">${esc(t('liveshare.live_now'))} · ${esc(s.host?.full_name || '')}</span></span>
      ${icon('headphones')}</a>`).join('')}
    <a class="ls-strip-link" href="${appUrl('pages/live-listen.html')}">${icon('radio')}<span>${esc(t('liveshare.recent_link', { count: data.length }))}</span>${icon('chevron-right')}</a>
  </div>`;
  icons(el);
}

function groupCard(g) {
  let action;
  if (g.is_member) action = `<a class="btn btn-sm btn-secondary" href="${groupHref(g.id)}">${icon('message-circle')}<span>${esc(t('common.open'))}</span></a>`;
  else if (g.is_pending && g.join_policy !== 'open') action = `<span class="nw-muted-pill">${icon('clock')}<span>${esc(t('network.pending'))}</span></span>`;
  else if (g.join_policy === 'open') action = `<button type="button" class="btn btn-sm btn-dark" data-join-open="${esc(g.id)}">${icon('log-in')}<span>${esc(t('network.join'))}</span></button>`;
  else action = `<button type="button" class="btn btn-sm btn-primary" data-request="${esc(g.id)}" data-name="${esc(g.name)}">${icon('send')}<span>${esc(t('network.request_join'))}</span></button>`;
  return `
    <article class="nw-group-card">
      <div class="row gap-3">
        ${groupAvatar(g)}
        <div class="min-w-0 flex-1">
          <h3 class="truncate">${esc(g.name)}</h3>
          <div class="nw-group-meta">
            <span>${icon('users')} ${esc(t('network.members', { count: g.member_count }))}</span>
            <span>${icon(g.join_policy === 'open' ? 'globe' : 'lock')} ${esc(policyLabel(g.join_policy))}</span>
          </div>
        </div>
      </div>
      ${g.description ? `<p class="nw-group-desc">${esc(g.description)}</p>` : ''}
      <div class="nw-group-foot">
        <span class="text-xs muted truncate">${g.kind === 'custom' && g.owner_name ? esc(t('network.created_by', { name: g.owner_name })) : esc(kindLabel(g.kind))}</span>
        ${action}
      </div>
    </article>`;
}

async function loadDiscover() {
  const box = document.getElementById('nw-public-groups');
  box.innerHTML = skeletonCards(3);
  try {
    const q = document.getElementById('nw-discover-search').value.trim();
    const { data, error } = await db.rpc('pran_not_discover_groups', { p_query: q || null, p_limit: 60 });
    if (error) throw error;
    const list = (data || []).filter((g) => g.kind === 'custom');
    box.innerHTML = list.length ? list.map(groupCard).join('') : emptyState({ icon: 'compass', title: t('network.empty_discover'), text: t('network.empty_discover_text') });
    icons(box);
  } catch (err) {
    box.innerHTML = errorState(err.message, loadDiscover);
  }
}

async function joinOpen(groupId, btn) {
  setLoading(btn, true);
  try {
    const { error } = await db.rpc('pran_not_request_join', { p_group: groupId, p_message: null });
    if (error) throw error;
    location.href = groupHref(groupId);
  } catch (err) {
    setLoading(btn, false);
    fail(err);
  }
}

function askRequest(groupId, name, btn) {
  const m = openModal({
    title: t('network.request_title', { name }),
    body: `<div class="field"><label for="rq-msg">${esc(t('network.request_message'))}</label>
      <textarea class="textarea" id="rq-msg" maxlength="300" rows="3" placeholder="${esc(t('network.request_message_ph'))}"></textarea></div>`,
    footer: `<button type="button" class="btn btn-secondary" data-close>${esc(t('common.cancel'))}</button>
             <button type="button" class="btn btn-primary" id="rq-ok">${icon('send')}<span>${esc(t('network.send_request'))}</span></button>`,
  });
  icons(m.el);
  m.el.querySelector('#rq-ok').addEventListener('click', async (e) => {
    setLoading(e.currentTarget, true);
    try {
      const { data, error } = await db.rpc('pran_not_request_join', { p_group: groupId, p_message: m.el.querySelector('#rq-msg').value });
      if (error) throw error;
      m.close();
      if (data === 'joined' || data === 'member') { location.href = groupHref(groupId); return; }
      toast(t('network.request_sent'), 'success');
      btn?.replaceWith(Object.assign(document.createElement('span'), { className: 'nw-muted-pill', textContent: t('network.pending') }));
    } catch (err) {
      setLoading(e.currentTarget, false);
      fail(err);
    }
  });
}

/* ------------------------------------------------------------------
   Etidyan
   ------------------------------------------------------------------ */
function connectionButton(p) {
  switch (p.connection) {
    case 'connected':
      return `<button type="button" class="btn btn-sm btn-dark" data-dm="${esc(p.id)}">${icon('message-circle')}<span>${esc(t('network.message'))}</span></button>`;
    case 'pending_out':
      return `<span class="nw-muted-pill">${icon('clock')}<span>${esc(t('network.pending'))}</span></span>`;
    case 'pending_in':
      return `<button type="button" class="btn btn-sm btn-primary" data-accept="${esc(p.id)}">${icon('user-check')}<span>${esc(t('network.accept'))}</span></button>`;
    default:
      return `<button type="button" class="btn btn-sm btn-secondary" data-connect="${esc(p.id)}">${icon('user-plus')}<span>${esc(t('network.connect'))}</span></button>`;
  }
}

function personCard(p) {
  return `
    <article class="nw-person" style="${hueStyle(p.faculty_id)}" data-person="${esc(p.id)}">
      <div class="nw-person-cover"></div>
      ${personAvatar(p, 'lg')}
      <h3 class="truncate">${esc(p.full_name || t('common.student'))}</h3>
      <p class="nw-person-uni truncate" title="${esc(p.university || '')}">${esc(p.university || t('network.university_unknown'))}</p>
      <div class="nw-chips is-center">${chipsFor({ ...p, university: null, university_short: null })}</div>
      <div class="nw-person-actions">${connectionButton(p)}</div>
    </article>`;
}

async function loadPeople({ reset = true } = {}) {
  const box = document.getElementById('nw-people');
  const more = document.getElementById('nw-people-more');
  if (reset) {
    people = []; peopleOffset = 0; peopleDone = false;
    box.innerHTML = skeletonCards(6);
  }
  setLoading(more, true);
  try {
    const { data, error } = await db.rpc('pran_not_student_directory', {
      p_query: document.getElementById('nw-people-search').value.trim() || null,
      p_faculty: document.getElementById('nw-people-faculty').value || null,
      p_university: document.getElementById('nw-people-university').value || null,
      p_limit: PAGE,
      p_offset: peopleOffset,
    });
    if (error) throw error;
    const rows = data || [];
    people = people.concat(rows);
    peopleOffset += rows.length;
    peopleDone = rows.length < PAGE;
    box.innerHTML = people.length ? people.map(personCard).join('') : emptyState({ icon: 'user-search', title: t('network.empty_people'), text: t('network.empty_people_text') });
    icons(box);
    if (reset) animateIn(box.querySelectorAll('.nw-person'), { stagger: 0.03 });
  } catch (err) {
    box.innerHTML = errorState(err.message, () => loadPeople());
  } finally {
    setLoading(more, false);
    more.hidden = peopleDone || !people.length;
  }
}

function fillPeopleFilters() {
  const fs = document.getElementById('nw-people-faculty');
  const us = document.getElementById('nw-people-university');
  fs.innerHTML = `<option value="">${esc(t('network.all_faculties'))}</option>${(overview?.faculties || [])
    .map((f) => `<option value="${esc(f.id)}">${esc(facultyName(f))} (${f.students})</option>`).join('')}`;
  us.innerHTML = `<option value="">${esc(t('network.all_universities'))}</option>${(overview?.universities || [])
    .map((u) => `<option value="${esc(u.id)}">${esc(u.short_name)} — ${esc(u.name)} (${u.students})</option>`).join('')}`;
}

async function connect(userId, btn) {
  setLoading(btn, true);
  try {
    const { data, error } = await db.rpc('pran_not_send_connection', { p_user: userId });
    if (error) throw error;
    updatePersonState(userId, data);
    toast(t(data === 'connected' ? 'network.now_connected' : 'network.connection_sent'), 'success');
  } catch (err) {
    setLoading(btn, false);
    fail(err);
  }
}

async function respond(userId, accept, btn) {
  setLoading(btn, true);
  try {
    const { data, error } = await db.rpc('pran_not_respond_connection', { p_user: userId, p_accept: accept });
    if (error) throw error;
    updatePersonState(userId, data);
    if (accept) toast(t('network.now_connected'), 'success');
    await Promise.all([refreshOverview(), loadRequests()]);
  } catch (err) {
    setLoading(btn, false);
    fail(err);
  }
}

function updatePersonState(userId, state) {
  const p = people.find((x) => x.id === userId);
  if (p) p.connection = state;
  document.querySelectorAll(`[data-person="${CSS.escape(userId)}"] .nw-person-actions`).forEach((el) => {
    el.innerHTML = connectionButton({ id: userId, connection: state });
    icons(el);
  });
}

async function openDirect(userId, btn) {
  setLoading(btn, true);
  try {
    const { data, error } = await db.rpc('pran_not_open_direct', { p_user: userId });
    if (error) throw error;
    location.href = groupHref(data);
  } catch (err) {
    setLoading(btn, false);
    fail(err);
  }
}

/* ------------------------------------------------------------------
   Demann
   ------------------------------------------------------------------ */
function requestRow(p, actions, extra = '') {
  return `
    <div class="nw-request">
      ${personAvatar(p)}
      <div class="flex-1 min-w-0">
        <div class="nw-request-name truncate">${esc(p.full_name || t('common.student'))}</div>
        <div class="nw-chips">${chipsFor(p)}</div>
        ${extra}
      </div>
      <div class="nw-request-actions">${actions}</div>
    </div>`;
}

async function loadRequests() {
  const box = document.getElementById('nw-requests');
  box.innerHTML = skeletonList(3, 76);
  try {
    const [{ data: conns, error: e1 }, { data: groupReqs, error: e2 }] = await Promise.all([
      db.rpc('pran_not_my_connections'),
      db.rpc('pran_not_my_incoming_requests'),
    ]);
    if (e1) throw e1;
    if (e2) throw e2;
    const incoming = conns?.incoming || [];
    const outgoing = conns?.outgoing || [];
    const connected = conns?.connected || [];
    const reqs = groupReqs || [];
    const blocks = [];
    blocks.push(`
      <section class="nw-section card">
        <h2 class="nw-section-title">${icon('user-plus')}<span>${esc(t('network.incoming_connections'))}</span><span class="nw-count">${incoming.length}</span></h2>
        ${incoming.length ? incoming.map((p) => requestRow(p, `
          <button type="button" class="btn btn-sm btn-primary" data-accept="${esc(p.id)}">${icon('check')}<span>${esc(t('network.accept'))}</span></button>
          <button type="button" class="btn btn-sm btn-ghost" data-decline="${esc(p.id)}">${icon('x')}<span>${esc(t('network.decline'))}</span></button>`)).join('')
          : `<p class="muted text-sm mb-0">${esc(t('network.no_incoming_connections'))}</p>`}
      </section>`);
    blocks.push(`
      <section class="nw-section card">
        <h2 class="nw-section-title">${icon('door-open')}<span>${esc(t('network.incoming_group_requests'))}</span><span class="nw-count">${reqs.length}</span></h2>
        ${reqs.length ? reqs.map((r) => requestRow(r.profile, `
          <button type="button" class="btn btn-sm btn-primary" data-req-accept="${esc(r.id)}">${icon('check')}<span>${esc(t('network.accept'))}</span></button>
          <button type="button" class="btn btn-sm btn-ghost" data-req-decline="${esc(r.id)}">${icon('x')}<span>${esc(t('network.decline'))}</span></button>`,
          `<div class="nw-request-group">${icon('arrow-right')} <a href="${groupHref(r.group_id)}">${esc(r.group_name)}</a></div>
           ${r.message ? `<p class="nw-request-msg">“${esc(r.message)}”</p>` : ''}`)).join('')
          : `<p class="muted text-sm mb-0">${esc(t('network.no_group_requests'))}</p>`}
      </section>`);
    blocks.push(`
      <section class="nw-section card">
        <h2 class="nw-section-title">${icon('users-round')}<span>${esc(t('network.my_connections'))}</span><span class="nw-count">${connected.length}</span></h2>
        ${connected.length ? `<div class="nw-mini-grid">${connected.map((p) => `
          <button type="button" class="nw-mini" data-dm="${esc(p.id)}" title="${esc(t('network.message'))}">
            ${personAvatar(p)}<span class="truncate">${esc(p.full_name || '')}</span>${icon('message-circle')}
          </button>`).join('')}</div>` : `<p class="muted text-sm mb-0">${esc(t('network.no_connections'))}</p>`}
        ${outgoing.length ? `<h3 class="nw-sub-title">${esc(t('network.outgoing'))}</h3>${outgoing.map((p) => requestRow(p,
          `<button type="button" class="btn btn-sm btn-ghost" data-cancel-conn="${esc(p.id)}">${icon('x')}<span>${esc(t('common.cancel'))}</span></button>`)).join('')}` : ''}
      </section>`);
    box.innerHTML = blocks.join('');
    icons(box);
  } catch (err) {
    box.innerHTML = errorState(err.message, loadRequests);
  }
}

async function decideGroupRequest(id, accept, btn) {
  setLoading(btn, true);
  try {
    const { error } = await db.rpc('pran_not_decide_join_request', { p_request: id, p_accept: accept });
    if (error) throw error;
    toast(t(accept ? 'network.request_accepted' : 'network.request_declined'), 'success');
    await Promise.all([refreshOverview(), loadRequests()]);
  } catch (err) {
    setLoading(btn, false);
    fail(err);
  }
}

/* ------------------------------------------------------------------
   Kreye gwoup
   ------------------------------------------------------------------ */
function openCreateGroup() {
  const faculties = overview?.faculties || [];
  const m = openModal({
    title: t('network.create_group'),
    body: `
      <div class="field"><label for="cg-name">${esc(t('network.group_name'))}</label>
        <input class="input" id="cg-name" maxlength="80" placeholder="${esc(t('network.group_name_ph'))}"></div>
      <div class="field"><label for="cg-desc">${esc(t('network.group_desc'))} <span class="muted font-normal">(${esc(t('common.optional'))})</span></label>
        <textarea class="textarea" id="cg-desc" maxlength="500" rows="3" placeholder="${esc(t('network.group_desc_ph'))}"></textarea></div>
      <div class="field"><label for="cg-fac">${esc(t('common.faculty'))} <span class="muted font-normal">(${esc(t('common.optional'))})</span></label>
        <select class="select" id="cg-fac"><option value="">—</option>${faculties.map((f) => `<option value="${esc(f.id)}" ${f.id === profile?.faculty_id ? 'selected' : ''}>${esc(facultyName(f))}</option>`).join('')}</select></div>
      <fieldset class="field" style="border:0;padding:0;margin:0;">
        <legend class="label mb-2">${esc(t('network.who_can_join'))}</legend>
        <div class="nw-policy-grid">
          ${['request', 'open', 'invite'].map((p, i) => `
            <label class="option nw-policy">
              <input type="radio" name="cg-policy" value="${p}" ${i === 0 ? 'checked' : ''}>
              <span class="icon-chip sm ${p === 'open' ? 'success' : p === 'invite' ? '' : 'accent'}">${icon(p === 'open' ? 'globe' : p === 'invite' ? 'key-round' : 'shield-check')}</span>
              <span><span class="font-display">${esc(policyLabel(p))}</span><br><span class="text-xs muted font-normal">${esc(t(`network.policy_${p}_desc`))}</span></span>
            </label>`).join('')}
        </div>
      </fieldset>
      <p class="text-sm" id="cg-err" role="alert" style="color:var(--c-error);min-height:1.2em;margin:var(--sp-3) 0 0;"></p>`,
    footer: `<button type="button" class="btn btn-secondary" data-close>${esc(t('common.cancel'))}</button>
             <button type="button" class="btn btn-primary" id="cg-ok">${icon('plus')}<span>${esc(t('common.create'))}</span></button>`,
  });
  icons(m.el);
  m.el.querySelector('#cg-ok').addEventListener('click', async (e) => {
    const name = m.el.querySelector('#cg-name').value.trim();
    if (name.length < 2) {
      m.el.querySelector('#cg-err').textContent = t('network.group_name_short');
      m.el.querySelector('#cg-name').focus();
      return;
    }
    setLoading(e.currentTarget, true);
    try {
      const { data, error } = await db.from('pran_not_study_groups').insert({
        owner_id: me.id,
        name,
        description: m.el.querySelector('#cg-desc').value.trim() || null,
        faculty_id: m.el.querySelector('#cg-fac').value || null,
        university_id: overview?.me?.university_id || null,
        join_policy: m.el.querySelector('input[name="cg-policy"]:checked').value,
      }).select('id').single();
      if (error) throw error;
      location.href = groupHref(data.id);
    } catch (err) {
      setLoading(e.currentTarget, false);
      fail(err);
    }
  });
}

/* ------------------------------------------------------------------
   Navigasyon ant onglè yo
   ------------------------------------------------------------------ */
const loaded = new Set();
function showTab(name, { push = true } = {}) {
  const tab = TABS.includes(name) ? name : 'groups';
  document.querySelectorAll('#nw-tabs [data-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === tab)));
  TABS.forEach((k) => { document.getElementById(`tab-${k}`).hidden = k !== tab; });
  if (push && location.hash !== `#${tab}`) history.replaceState(null, '', `#${tab}`);
  if (!loaded.has(tab)) {
    loaded.add(tab);
    if (tab === 'discover') loadDiscover();
    if (tab === 'people') loadPeople();
    if (tab === 'requests') loadRequests();
  }
}

async function refreshOverview() {
  const { data, error } = await db.rpc('pran_not_network_overview');
  if (error) throw error;
  overview = data;
  renderBadges();
}

function bindDelegates() {
  document.addEventListener('click', (e) => {
    const el = e.target.closest('button, a');
    if (!el) return;
    const d = el.dataset;
    if (d.tabLink) { e.preventDefault(); showTab(d.tabLink); document.getElementById('nw-tabs').scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
    if (d.joinOpen) return joinOpen(d.joinOpen, el);
    if (d.request) return askRequest(d.request, d.name, el);
    if (d.connect) return connect(d.connect, el);
    if (d.accept) return respond(d.accept, true, el);
    if (d.decline) return respond(d.decline, false, el);
    if (d.dm) return openDirect(d.dm, el);
    if (d.reqAccept) return decideGroupRequest(d.reqAccept, true, el);
    if (d.reqDecline) return decideGroupRequest(d.reqDecline, false, el);
    if (d.cancelConn) {
      setLoading(el, true);
      return db.from('pran_not_connections').delete().eq('requester_id', me.id).eq('addressee_id', d.cancelConn)
        .then(({ error }) => { if (error) { setLoading(el, false); fail(error); } else loadRequests(); });
    }
    if (d.browseFaculty || d.browseUniversity) {
      document.getElementById('nw-people-faculty').value = d.browseFaculty || '';
      document.getElementById('nw-people-university').value = d.browseUniversity || '';
      document.getElementById('nw-people-search').value = '';
      loaded.add('people');
      showTab('people');
      loadPeople();
    }
  });
}

(async () => {
  const auth = await requireAuth();
  me = auth.user;
  profile = auth.profile;
  await initAppChrome({ profile, user: me, active: 'network' });
  pageEnter();

  document.querySelectorAll('#nw-tabs [data-tab]').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));
  document.getElementById('nw-groups-search').addEventListener('input', debounce(renderGroups, 120));
  document.getElementById('nw-discover-search').addEventListener('input', debounce(loadDiscover, 350));
  document.getElementById('nw-universities-search')?.addEventListener('input', debounce(renderCommunities, 120));
  ['nw-people-faculty', 'nw-people-university'].forEach((id) => document.getElementById(id).addEventListener('change', () => loadPeople()));
  document.getElementById('nw-people-search').addEventListener('input', debounce(() => loadPeople(), 350));
  document.getElementById('nw-people-more').addEventListener('click', () => loadPeople({ reset: false }));
  document.getElementById('nw-create-2')?.addEventListener('click', openCreateGroup);
  bindDelegates();

  try {
    await refreshOverview();
    await loadMyGroups();
  } catch (err) {
    if (isMissingNetwork(err)) {
      document.getElementById('nw-setup').innerHTML = `<div class="alert alert-warning">${icon('database')}<div>${esc(t('network.setup_sql'))}</div></div>`;
      icons(document.getElementById('nw-setup'));
      document.getElementById('nw-groups-list').innerHTML = '';
      return;
    }
    document.getElementById('nw-groups-list').innerHTML = errorState(err.message, () => location.reload());
    return;
  }
  renderHero();
  renderCommunities();
  loadLiveStrip();
  fillPeopleFilters();
  showTab(location.hash.replace('#', ''), { push: false });
  window.addEventListener('hashchange', () => showTab(location.hash.replace('#', ''), { push: false }));
  document.documentElement.lang = getLang();
})();
