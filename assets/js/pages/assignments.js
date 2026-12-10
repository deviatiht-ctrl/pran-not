/* =====================================================================
   PRAN NÒT - pages/assignments.js
   Liste et création des devoirs avec suivi des échéances.
   ===================================================================== */
import '../supabase.js';
import { requireAuth, appUrl } from '../auth.js';
import { initAppChrome, setTutorContext } from '../navbar.js';
import { t, formatDate, formatRelative } from '../i18n.js';
import {
  icons, icon, esc, emptyState, openModal, confirmDialog, toast, handleError, setLoading, getParam, animateIn, pageEnter,
} from '../utils.js';
import { cacheSet, cacheGet } from '../offline.js';

const db = window.db;
let userRef = null;
let courses = [];
let assignments = [];
let statusFilter = '';

function statusBadge(s) {
  const cls = s === 'done' || s === 'submitted' ? 'badge-success' : s === 'in_progress' ? 'badge-info' : 'badge-warning';
  return `<span class="badge ${cls}">${esc(t(`assignments.status_${s}`))}</span>`;
}

function renderList() {
  const grid = document.getElementById('assignments-grid');
  const rows = assignments.filter((a) => !statusFilter || a.status === statusFilter);

  if (!rows.length) {
    grid.className = '';
    grid.innerHTML = emptyState({
      icon: 'clipboard-list',
      title: t('assignments.empty_title'),
      text: t('assignments.empty_text'),
      action: `<button type="button" class="btn btn-primary" id="empty-asg-btn">${icon('plus')}<span>${esc(t('assignments.new'))}</span></button>`,
    });
    grid.querySelector('#empty-asg-btn')?.addEventListener('click', openNewModal);
    icons(grid);
    return;
  }

  grid.className = 'grid grid-3';
  grid.innerHTML = rows.map((a) => {
    const c = courses.find((x) => x.id === a.course_id);
    const subjectLabel = c?.name || a.cover?.subject || '';
    const profLabel = a.cover?.professor || '';
    const dueStr = a.due_at ? `${formatDate(a.due_at)} (${formatRelative(a.due_at)})` : '';
    return `<article class="card">
      <div class="card-head">
        ${statusBadge(a.status)}
        <button type="button" class="btn-icon" data-del-asg="${esc(a.id)}" aria-label="${esc(t('common.delete'))}">${icon('trash-2')}</button>
      </div>
      <a href="./assignment.html?id=${esc(a.id)}" style="text-decoration:none;">
        <h2 class="card-title">${esc(a.title)}</h2>
        <p class="text-sm muted line-clamp-2 mb-2">${esc(a.instructions || '')}</p>
      </a>
      <div class="card-meta mb-4">
        ${subjectLabel ? `<span>${esc(subjectLabel)}</span>` : ''}
        ${profLabel ? `<span>• Prof. ${esc(profLabel)}</span>` : ''}
        ${dueStr ? `<span>• ${esc(dueStr)}</span>` : ''}
      </div>
      <a class="btn btn-sm btn-primary" href="./assignment.html?id=${esc(a.id)}">${icon('arrow-right')}<span>${esc(t('common.open'))}</span></a>
    </article>`;
  }).join('');

  grid.querySelectorAll('[data-del-asg]').forEach((b) => {
    b.addEventListener('click', async () => {
      const ok = await confirmDialog({ title: t('common.delete'), message: t('common.confirm_title'), danger: true });
      if (!ok) return;
      const { error } = await db.from('pran_not_assignments').delete().eq('id', b.dataset.delAsg);
      if (error) handleError(error);
      else {
        assignments = assignments.filter((x) => x.id !== b.dataset.delAsg);
        toast(t('common.deleted'), 'success');
        renderList();
      }
    });
  });

  icons(grid);
  animateIn('#assignments-grid article');
}

function openNewModal() {
  const preCourse = getParam('course') || '';
  const isFr = (document.documentElement.lang || '').startsWith('fr');
  const m = openModal({
    title: t('assignments.new'),
    body: `
      <div class="field">
        <label for="asg-title">${esc(t('assignments.title_field'))} *</label>
        <input class="input" id="asg-title" required placeholder="${esc(t('assignments.title_ph'))}">
      </div>
      <div class="field">
        <label for="asg-inst">${esc(t('assignments.instructions'))}</label>
        <textarea class="textarea" id="asg-inst" rows="4" placeholder="${esc(t('assignments.prompt_instructions_ph'))}"></textarea>
      </div>
      <div class="form-row">
        <div class="field">
          <label for="asg-due">${esc(t('assignments.due_at'))}</label>
          <input class="input" id="asg-due" type="datetime-local">
        </div>
        <div class="field">
          <label for="asg-prof">${isFr ? 'Nom du professeur (optionnel)' : 'Non pwofesè a (opsyonèl)'}</label>
          <input class="input" id="asg-prof" type="text" placeholder="${isFr ? 'Ex : Me Jean Baptiste' : 'Egzanp : Me Jean Baptiste'}">
        </div>
      </div>
      <div class="form-row">
        <div class="field">
          <label for="asg-course">${isFr ? 'Matière / Cours (optionnel)' : 'Matyè / Kou (opsyonèl)'}</label>
          <select class="select" id="asg-course">
            <option value="">${esc(t('common.no_course'))}</option>
            ${courses.map((c) => `<option value="${esc(c.id)}" ${c.id === preCourse ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label for="asg-subject">${isFr ? 'Ou saisir la matière (optionnel)' : 'Oswa tape matyè a (opsyonèl)'}</label>
          <input class="input" id="asg-subject" type="text" placeholder="${isFr ? 'Ex : Droit civil, Philosophie...' : 'Egzanp : Dwa sivil, Filozofi...'}">
        </div>
      </div>`,
    footer: `<button type="button" class="btn btn-secondary" data-close>${esc(t('common.cancel'))}</button>
             <button type="button" class="btn btn-primary" id="asg-save">${esc(t('common.save'))}</button>`,
  });

  const saveBtn = m.el.querySelector('#asg-save');
  saveBtn.addEventListener('click', async () => {
    const title = m.el.querySelector('#asg-title').value.trim();
    if (!title) { toast(t('errors.required'), 'warning'); return; }
    setLoading(saveBtn, true);
    try {
      const dueVal = m.el.querySelector('#asg-due').value;
      const courseId = m.el.querySelector('#asg-course').value || null;
      const profName = m.el.querySelector('#asg-prof').value.trim();
      const subjectName = m.el.querySelector('#asg-subject').value.trim();
      const coverPayload = {};
      if (profName) coverPayload.professor = profName;
      if (subjectName) coverPayload.subject = subjectName;

      const { data, error } = await db.from('pran_not_assignments').insert({
        user_id: userRef.id,
        course_id: courseId,
        title,
        instructions: m.el.querySelector('#asg-inst').value.trim() || null,
        due_at: dueVal ? new Date(dueVal).toISOString() : null,
        cover: coverPayload,
      }).select().single();
      if (error) throw error;
      location.href = appUrl(`pages/assignment.html?id=${data.id}`);
    } catch (err) {
      handleError(err);
      setLoading(saveBtn, false);
    }
  });
}

(async () => {
  const { user, profile } = await requireAuth();
  userRef = user;

  await initAppChrome({ profile, user, active: 'assignments' });
  setTutorContext({ contextType: 'general', contextTitle: t('assignments.title') });
  pageEnter();

  const userCoursesKey = `courses_list_${user.id}`;
  const userAsgsKey = `assignments_list_${user.id}`;

  const [cachedCourses, cachedAsgs] = await Promise.all([
    cacheGet(userCoursesKey).then((c) => c || cacheGet('courses_list')),
    cacheGet(userAsgsKey).then((a) => a || cacheGet('assignments_list')),
  ]);
  if (cachedCourses) courses = cachedCourses.filter((c) => !c.user_id || c.user_id === user.id);
  if (cachedAsgs) {
    assignments = cachedAsgs.filter((a) => !a.user_id || a.user_id === user.id);
    renderList();
  }

  if (navigator.onLine) {
    try {
      const [cRes, aRes] = await Promise.all([
        db.from('pran_not_courses').select('id, name').eq('user_id', user.id).eq('archived', false).order('name'),
        db.from('pran_not_assignments').select('*').eq('user_id', user.id).order('due_at', { ascending: true, nullsFirst: false }),
      ]);
      if (cRes.data) {
        courses = cRes.data;
        await cacheSet(userCoursesKey, courses);
        await cacheSet('courses_list', courses);
      }
      if (aRes.data) {
        assignments = aRes.data;
        await cacheSet(userAsgsKey, assignments);
        await cacheSet('assignments_list', assignments);
      }
      renderList();
    } catch (err) {
      if (!assignments.length) {
        renderList();
        handleError(err);
      }
    }
  } else if (!assignments.length) {
    renderList();
  }

  document.getElementById('new-assignment-btn').addEventListener('click', openNewModal);
  document.querySelectorAll('#asg-filters button').forEach((b) => {
    b.addEventListener('click', () => {
      statusFilter = b.dataset.status;
      document.querySelectorAll('#asg-filters button').forEach((x) => x.setAttribute('aria-pressed', x === b ? 'true' : 'false'));
      renderList();
    });
  });
})();
