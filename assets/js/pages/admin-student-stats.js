import '../supabase.js';
import { initAdminPage } from './admin-common.js';
import { getLang } from '../i18n.js';
import { activityDay } from '../analytics.js';
import { esc } from '../utils.js';

const db = window.db;
const el = (id) => document.getElementById(id);
const PAGE = 25;
const NOTE_PAGE = 20;
let labels, days = [], students = [], filtered = [], page = 0, selected = null, notePage = 0;
let loading = false;

function translations(fr) {
  return fr ? {
    title: 'Statistiques des étudiants', sub: 'Activité observée, notes et universités des comptes.',
    refresh: 'Actualiser', loading: 'Chargement des statistiques…', error: 'Impossible de charger les statistiques. Réessayez.',
    total: 'Étudiants', notes: 'Notes', today: 'Actifs aujourd’hui', week: 'Actifs sur 7 jours',
    daily: 'Activité sur 30 jours', dailySub: 'Comptes distincts ayant une activité enregistrée, heure d’Haïti.',
    universities: 'Universités les plus représentées', list: 'Étudiants', search: 'Rechercher un étudiant',
    all: 'Toutes les universités', sortDays: 'Plus de jours actifs', sortNotes: 'Plus de notes', sortRecent: 'Dernière activité',
    student: 'Étudiant', university: 'Université', days: 'Jours actifs', last: 'Dernière activité',
    detail: 'Voir les détails', close: 'Fermer', noteList: 'Notes de cet étudiant', noNotes: 'Aucune note.',
    open: 'Lire', noData: 'Aucun résultat.', observed: 'Jours avec activité enregistrée sur 30 jours',
    historical: 'Les jours passés dépendent des visites déjà enregistrées. Le suivi quotidien commence avec cette mise à jour.',
    prev: 'Précédent', next: 'Suivant', noteError: 'Impossible de charger cette note.', date: 'Date',
    unknown: 'Université non renseignée', never: 'Aucune activité enregistrée',
  } : {
    title: 'Statistik etidyan', sub: 'Aktivite ki anrejistre, nòt ak inivèsite kont yo.',
    refresh: 'Rafrechi', loading: 'N ap chaje estatistik yo…', error: 'Nou pa rive chaje estatistik yo. Eseye ankò.',
    total: 'Etidyan', notes: 'Nòt', today: 'Aktif jodi a', week: 'Aktif nan 7 jou',
    daily: 'Aktivite sou 30 jou', dailySub: 'Kont diferan ki gen aktivite anrejistre, lè Ayiti.',
    universities: 'Inivèsite ki gen plis etidyan', list: 'Etidyan', search: 'Chèche yon etidyan',
    all: 'Tout inivèsite', sortDays: 'Plis jou aktif', sortNotes: 'Plis nòt', sortRecent: 'Dènye aktivite',
    student: 'Etidyan', university: 'Inivèsite', days: 'Jou aktif', last: 'Dènye aktivite',
    detail: 'Gade detay', close: 'Fèmen', noteList: 'Nòt etidyan an', noNotes: 'Pa gen nòt.',
    open: 'Li', noData: 'Pa gen rezilta.', observed: 'Jou ki gen aktivite anrejistre sou 30 jou',
    historical: 'Jou ki pase yo depann de vizit ki te anrejistre deja. Swivi chak jou kòmanse ak mizajou sa a.',
    prev: 'Anvan', next: 'Apre', noteError: 'Nou pa rive chaje nòt sa a.', date: 'Dat',
    unknown: 'Inivèsite pa presize', never: 'Pa gen aktivite anrejistre',
  };
}

function dateLabel(value) {
  if (!value) return labels.never;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) value += 'T12:00:00Z';
  return new Intl.DateTimeFormat(getLang() === 'fr' ? 'fr-FR' : 'fr-HT', {
    timeZone: 'America/Port-au-Prince', day: 'numeric', month: 'short', year: 'numeric',
  }).format(new Date(value));
}

function makeDays() {
  const today = Date.parse(activityDay() + 'T12:00:00Z');
  return Array.from({ length: 30 }, (_, i) => new Date(today - (29 - i) * 86400000).toISOString().slice(0, 10));
}

async function readPages(makeQuery, consume) {
  const size = 500;
  for (let start = 0; ; start += size) {
    const { data, error } = await makeQuery().range(start, start + size - 1);
    if (error) throw error;
    const rows = data || [];
    for (const row of rows) consume(row);
    if (rows.length < size) break;
  }
}

async function load() {
  if (loading) return;
  loading = true;
  el('stats-refresh').disabled = true;
  el('stats-status').textContent = labels.loading;
  try {
    days = makeDays();
    const profiles = new Map(), noteCounts = new Map(), activity = new Map();
    const daySet = new Set(days);
    const since = new Date(Date.now() - 32 * 86400000).toISOString();
    const mark = (id, day) => {
      if (!id || !daySet.has(day)) return;
      if (!activity.has(id)) activity.set(id, new Set());
      activity.get(id).add(day);
    };
    await Promise.all([
      readPages(() => db.from('pran_not_profiles')
        .select('id, full_name, university, last_seen_at').order('id'), (p) => profiles.set(p.id, p)),
      readPages(() => db.from('pran_not_notes').select('id, user_id').order('id'),
        (n) => noteCounts.set(n.user_id, (noteCounts.get(n.user_id) || 0) + 1)),
      readPages(() => db.from('pran_not_site_visits').select('id, user_id, created_at')
        .in('event_type', ['page_view', 'app_activity']).not('user_id', 'is', null)
        .gte('created_at', since).order('id'),
        (v) => { if (v.created_at) mark(v.user_id, activityDay(v.created_at)); }),
    ]);
    students = [...profiles.values()].map((p) => {
      if (p.last_seen_at) mark(p.id, activityDay(p.last_seen_at));
      const activeDays = activity.get(p.id) || new Set();
      const lastDay = [...activeDays].sort().at(-1);
      const seenDay = p.last_seen_at ? activityDay(p.last_seen_at) : '';
      return { ...p, university: p.university || labels.unknown,
        noteCount: noteCounts.get(p.id) || 0, activeDays,
        lastDay: lastDay && lastDay > seenDay ? lastDay : seenDay };
    });
    renderOverview();
    renderFilters();
    page = 0;
    renderTable();
    if (selected) {
      selected = students.find((s) => s.id === selected.id) || null;
      if (selected) await renderDetail();
      else el('stats-detail').hidden = true;
    }
    el('stats-status').textContent = '';
  } catch {
    el('stats-status').textContent = labels.error;
  } finally {
    loading = false;
    el('stats-refresh').disabled = false;
  }
}

function renderOverview() {
  const today = days.at(-1), week = new Set(days.slice(-7));
  const totalNotes = students.reduce((sum, s) => sum + s.noteCount, 0);
  const values = [
    [labels.total, students.length], [labels.notes, totalNotes],
    [labels.today, students.filter((s) => s.activeDays.has(today)).length],
    [labels.week, students.filter((s) => [...s.activeDays].some((d) => week.has(d))).length],
  ];
  el('stats-kpis').innerHTML = values.map(([label, n]) =>
    `<article class="card card-sm stat"><span class="stat-label">${esc(label)}</span><div class="stat-value">${n.toLocaleString()}</div></article>`).join('');
  const daily = days.map((d) => students.filter((s) => s.activeDays.has(d)).length);
  const max = Math.max(1, ...daily);
  el('stats-chart').innerHTML = daily.map((n, i) => {
    const title = `${days[i]} · ${n} ${labels.total}`;
    return `<div class="stats-bar" tabindex="0" role="img" aria-label="${esc(title)}" title="${esc(title)}" style="height:${Math.max(2, n / max * 100)}%"></div>`;
  }).join('');
  const groups = universityGroups();
  const top = groups.slice(0, 8);
  const largest = Math.max(1, ...top.map((g) => g.count));
  el('stats-universities').innerHTML = top.map((g) =>
    `<div class="stats-uni-row"><span>${esc(g.name)}</span><strong>${g.count}</strong><div class="stats-uni-track"><span style="width:${g.count / largest * 100}%"></span></div></div>`).join('') || esc(labels.noData);
}

function universityGroups() {
  const groups = new Map();
  for (const s of students) groups.set(s.university, (groups.get(s.university) || 0) + 1);
  return [...groups].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

function renderFilters() {
  const filter = el('stats-uni-filter'), old = filter.value;
  filter.innerHTML = `<option value="">${esc(labels.all)}</option>` + universityGroups()
    .map((g) => `<option value="${esc(g.name)}">${esc(g.name)}</option>`).join('');
  if ([...filter.options].some((o) => o.value === old)) filter.value = old;
}

function renderTable() {
  const q = el('stats-search').value.trim().toLocaleLowerCase();
  const uni = el('stats-uni-filter').value, sort = el('stats-sort').value;
  filtered = students.filter((s) => (!uni || s.university === uni) &&
    (!q || `${s.full_name || ''} ${s.university}`.toLocaleLowerCase().includes(q)));
  filtered.sort((a, b) => sort === 'notes' ? b.noteCount - a.noteCount :
    sort === 'recent' ? (b.lastDay || '').localeCompare(a.lastDay || '') :
      b.activeDays.size - a.activeDays.size || b.noteCount - a.noteCount);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE));
  page = Math.min(page, pages - 1);
  const rows = filtered.slice(page * PAGE, (page + 1) * PAGE);
  el('stats-table').innerHTML = rows.length ? `<table class="table"><thead><tr>
    <th>${esc(labels.student)}</th><th>${esc(labels.university)}</th><th>${esc(labels.notes)}</th>
    <th>${esc(labels.days)}</th><th>${esc(labels.last)}</th><th></th></tr></thead><tbody>
    ${rows.map((s) => `<tr><td><strong>${esc(s.full_name || '—')}</strong></td><td>${esc(s.university)}</td>
      <td>${s.noteCount}</td><td>${s.activeDays.size}/30</td><td>${esc(dateLabel(s.lastDay))}</td>
      <td><button type="button" class="btn btn-sm btn-secondary" data-student="${esc(s.id)}">${esc(labels.detail)}</button></td></tr>`).join('')}
    </tbody></table>` : `<p class="muted">${esc(labels.noData)}</p>`;
  el('stats-pagination').innerHTML = `<button class="btn btn-sm btn-secondary" data-page="-1" ${page === 0 ? 'disabled' : ''}>${esc(labels.prev)}</button>
    <span>${page + 1} / ${pages} · ${filtered.length}</span>
    <button class="btn btn-sm btn-secondary" data-page="1" ${page + 1 >= pages ? 'disabled' : ''}>${esc(labels.next)}</button>`;
  el('stats-table').querySelectorAll('[data-student]').forEach((b) => b.addEventListener('click', () => {
    selected = students.find((s) => s.id === b.dataset.student);
    notePage = 0;
    renderDetail();
    el('stats-detail').scrollIntoView({ behavior: 'smooth', block: 'start' });
    el('stats-detail').focus({ preventScroll: true });
  }));
  el('stats-pagination').querySelectorAll('[data-page]').forEach((b) => b.addEventListener('click', () => {
    page += Number(b.dataset.page); renderTable();
  }));
}

async function renderDetail() {
  const s = selected;
  if (!s) return;
  const box = el('stats-detail');
  box.hidden = false;
  box.innerHTML = `<div class="section-head"><h2>${esc(s.full_name || labels.student)}</h2>
    <button class="btn btn-sm btn-secondary" id="stats-close">${esc(labels.close)}</button></div>
    <p class="muted">${esc(s.university)} · ${s.noteCount} ${esc(labels.notes)}</p>
    <strong>${esc(labels.observed)} · ${s.activeDays.size}/30</strong>
    <div class="stats-detail-days">${days.map((d) => `<span class="stats-day ${s.activeDays.has(d) ? 'active' : ''}" title="${d}" aria-label="${d}">${d.slice(-2)}</span>`).join('')}</div>
    <p class="muted text-xs">${esc(labels.historical)}</p>
    <h3>${esc(labels.noteList)}</h3><div id="stats-note-list" role="status">${esc(labels.loading)}</div>`;
  el('stats-close').onclick = () => { selected = null; box.hidden = true; };
  const list = el('stats-note-list');
  const { data, error } = await db.from('pran_not_notes').select('id, title, created_at')
    .eq('user_id', s.id).order('created_at', { ascending: false }).order('id')
    .range(notePage * NOTE_PAGE, (notePage + 1) * NOTE_PAGE - 1);
  if (selected !== s || !list.isConnected) return;
  if (error) { list.textContent = labels.noteError; return; }
  list.innerHTML = (data || []).map((n) => `<div class="stats-note">
    <strong>${esc(n.title || '—')}</strong><div class="muted text-xs">${esc(dateLabel(n.created_at))}</div>
    <button type="button" class="btn btn-sm btn-secondary" data-note="${esc(n.id)}">${esc(labels.open)}</button>
    <div class="stats-note-content" hidden></div></div>`).join('') || esc(labels.noNotes);
  if (s.noteCount > NOTE_PAGE) list.insertAdjacentHTML('beforeend', `<div class="pagination">
    <button class="btn btn-sm btn-secondary" data-note-page="-1" ${notePage === 0 ? 'disabled' : ''}>${esc(labels.prev)}</button>
    <span>${notePage + 1}</span><button class="btn btn-sm btn-secondary" data-note-page="1" ${(notePage + 1) * NOTE_PAGE >= s.noteCount ? 'disabled' : ''}>${esc(labels.next)}</button></div>`);
  list.querySelectorAll('[data-note-page]').forEach((b) => b.onclick = () => {
    notePage += Number(b.dataset.notePage); renderDetail();
  });
  list.querySelectorAll('[data-note]').forEach((b) => b.onclick = async () => {
    const content = b.parentElement.querySelector('.stats-note-content');
    if (!content.hidden) { content.hidden = true; return; }
    content.hidden = false;
    content.textContent = labels.loading;
    const { data: note, error: noteErr } = await db.from('pran_not_notes').select('content_text, raw_text')
      .eq('id', b.dataset.note).eq('user_id', s.id).maybeSingle();
    content.innerHTML = `<pre class="stats-note-body">${esc(noteErr || !note ? labels.noteError : note.content_text || note.raw_text || labels.noNotes)}</pre>`;
  });
}

async function init() {
  await initAdminPage('student-stats');
  labels = translations(getLang() === 'fr');
  for (const [id, text] of Object.entries({
    'stats-title': labels.title, 'stats-sub': labels.sub, 'stats-refresh': labels.refresh,
    'stats-daily-title': labels.daily, 'stats-daily-sub': labels.dailySub + ' ' + labels.historical,
    'stats-uni-title': labels.universities, 'stats-list-title': labels.list,
  })) el(id).textContent = text;
  el('stats-search').placeholder = labels.search;
  el('stats-search').setAttribute('aria-label', labels.search);
  el('stats-uni-filter').setAttribute('aria-label', labels.university);
  el('stats-sort').setAttribute('aria-label', labels.list);
  el('stats-sort').innerHTML = `<option value="days">${esc(labels.sortDays)}</option>
    <option value="notes">${esc(labels.sortNotes)}</option><option value="recent">${esc(labels.sortRecent)}</option>`;
  el('stats-refresh').onclick = load;
  el('stats-search').oninput = el('stats-uni-filter').onchange = el('stats-sort').onchange = () => { page = 0; renderTable(); };
  await load();
}
init();
