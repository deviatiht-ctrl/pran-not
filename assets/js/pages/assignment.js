/* =====================================================================
   PRAN NÒT - pages/assignment.js
   Atelier Devwa modèn style ChatGPT :
   - Konvèsasyon dirèk ak IA a (ou tape egzakteman sa w vle l ba ou, ak posiblite mete PDF/Word/Foto)
   - Bouton sou chak repons IA : Mete nan devwa a (nòt), Ranplase, Kopye, Telechaje Word (.docx)
   - Editè nòt devwa a (Quill) + Paj kouvèti + Ekspòtasyon Word (.docx) ak PDF
   ===================================================================== */
import '../supabase.js';
import { requireAuth } from '../auth.js';
import { initAppChrome, setTutorContext } from '../navbar.js';
import { t, getLang, formatDate } from '../i18n.js';
import {
  icons, icon, esc, getParam, isUuid, toast, handleError, setLoading,
  loadScript, loadStyle, CDN, sanitizeHtml, pageEnter, checkFileSize,
  extractPdfText, renderMarkdown, htmlToText,
} from '../utils.js';
import { callEdge, ocrBoard } from '../ai.js';
import { exportAssignmentPdf, exportAssignmentDocx, importFromWord } from '../export.js';
import { cacheSet, cacheGet, enqueue, isNetworkError } from '../offline.js';
import {
  extractTextFromAnyFile, saveCourseDocumentToLibrary,
  fetchAvailableBooksAndCourseDocs, fetchBookContextText,
} from '../course-docs.js';

const db = window.db;
let userRef = null;
let profileRef = null;
let assignment = null;
let course = null;
let quill = null;
let chatHistory = []; // [{ role: 'user'|'assistant', content: string, provider?: string }]
let attachedDocText = '';
let attachedDocName = '';
let availableBooks = [];
let courseDocs = [];
let courseSyllabusRaw = null;
let selectedSourceId = '';
let isSending = false;

function isFr() {
  return getLang() === 'fr';
}

function getEditorHtml() {
  if (quill?.root) return sanitizeHtml(quill.root.innerHTML);
  const fb = document.getElementById('asg-quill-fallback');
  if (fb) return `<p>${esc(fb.value).replace(/\n{2,}/g, '</p><p>').replace(/\n/g, '<br>')}</p>`;
  return assignment?.content_html || '';
}

function getEditorPlainText() {
  if (quill?.root) return htmlToText(quill.root.innerHTML).trim();
  const fb = document.getElementById('asg-quill-fallback');
  return (fb?.value || '').trim();
}

function htmlTablesToReadableBlocks(html) {
  const doc = new DOMParser().parseFromString(`<div>${html || ''}</div>`, 'text/html');
  doc.querySelectorAll('table').forEach((table) => {
    const rows = Array.from(table.querySelectorAll('tr'));
    const headers = rows[0] ? Array.from(rows[0].querySelectorAll('th,td')).map((c) => c.textContent.trim()) : [];
    const ul = doc.createElement('ul');
    rows.forEach((tr, rIdx) => {
      if (rIdx === 0 && tr.querySelector('th')) return;
      const cells = Array.from(tr.querySelectorAll('td,th')).map((c) => c.textContent.trim());
      if (!cells.length) return;
      const li = doc.createElement('li');
      li.textContent = cells.map((c, i) => (headers[i] && headers[i] !== c ? `${headers[i]} : ${c}` : c)).join(' — ');
      ul.appendChild(li);
    });
    table.replaceWith(ul);
  });
  return doc.body.firstChild?.innerHTML || html;
}

function insertAiIntoEditor(markdownText, replaceAll = false) {
  if (!markdownText) return;
  if (replaceAll) {
    const msg = isFr()
      ? 'Remplacer tout le contenu actuel du devoir par cette réponse ?'
      : 'Èske ou vle ranplase tout tèks devwa a nèt ak repons sa a ?';
    if (!window.confirm(msg)) return;
  }

  const html = htmlTablesToReadableBlocks(sanitizeHtml(renderMarkdown(markdownText)));
  if (quill?.clipboard?.dangerouslyPasteHTML) {
    if (replaceAll) {
      quill.setText('');
      quill.clipboard.dangerouslyPasteHTML(0, html);
    } else {
      const len = Math.max(0, quill.getLength() - 1);
      if (len > 0) {
        quill.insertText(len, '\n');
        quill.clipboard.dangerouslyPasteHTML(len + 1, html);
      } else {
        quill.clipboard.dangerouslyPasteHTML(0, html);
      }
    }
  } else if (quill?.root) {
    quill.root.innerHTML = replaceAll ? html : `${quill.root.innerHTML}${html}`;
  } else {
    const fb = document.getElementById('asg-quill-fallback');
    if (fb) {
      fb.value = replaceAll ? markdownText : `${fb.value}\n\n${markdownText}`.trim();
    }
  }

  updateWordBadge();
  toast(
    replaceAll
      ? (isFr() ? 'Contenu du devoir remplacé !' : 'Tèks devwa a ranplase !')
      : (isFr() ? 'Ajouté dans votre devoir !' : 'Mete nan devwa a avèk siksè !'),
    'success',
  );
  saveAssignment(true);
}

async function copyTextToClipboard(text) {
  if (!text) return;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    toast(isFr() ? 'Copié !' : 'Kopye !', 'success');
  } catch {
    toast(isFr() ? 'Impossible de copier.' : 'Pa kapab kopye.', 'warning');
  }
}

function updateWordBadge() {
  const badge = document.getElementById('asg-editor-words');
  if (!badge) return;
  const txt = getEditorPlainText();
  const count = txt ? txt.split(/\s+/).filter(Boolean).length : 0;
  badge.textContent = `${count} ${isFr() ? 'mots' : 'mo'}`;
}

function gatherState() {
  const cov = {
    ...(assignment.cover || {}),
    template: document.getElementById('cov-tpl')?.value || assignment.cover?.template || 'classique',
    university: document.getElementById('cov-uni')?.value.trim() || '',
    faculty: document.getElementById('cov-fac')?.value.trim() || '',
    professor: document.getElementById('cov-prof')?.value.trim() || '',
    subject: document.getElementById('cov-subj')?.value.trim() || assignment.cover?.subject || '',
    student: document.getElementById('cov-stu')?.value.trim() || '',
    level: document.getElementById('cov-lvl')?.value.trim() || '',
    date: document.getElementById('cov-date')?.value.trim() || '',
  };
  return {
    instructions: document.getElementById('asg-inst-ed')?.value.trim() || assignment.instructions || null,
    status: document.getElementById('asg-status')?.value || assignment.status || 'todo',
    content_html: getEditorHtml(),
    cover: cov,
    plan: {
      ...(assignment.plan || {}),
      chat_history: chatHistory.slice(-24),
    },
  };
}

async function saveAssignment(silent = false) {
  const state = gatherState();
  Object.assign(assignment, state);

  const localData = { assignment, course };
  await cacheSet(`assignment_${assignment.id}`, localData);

  if (!navigator.onLine) {
    await enqueue({ type: 'update_assignment', payload: { id: assignment.id, data: state } });
    if (!silent) toast(t('offline.saved_locally'), 'info');
    return;
  }

  try {
    const { error } = await db
      .from('pran_not_assignments')
      .update({
        ...state,
        updated_at: new Date().toISOString(),
      })
      .eq('id', assignment.id);
    if (error) throw error;
    if (!silent) toast(t('common.saved'), 'success');
  } catch (err) {
    if (isNetworkError(err)) {
      await enqueue({ type: 'update_assignment', payload: { id: assignment.id, data: state } });
      if (!silent) toast(t('offline.saved_locally'), 'info');
    } else if (!silent) {
      handleError(err);
    }
  }
}

async function exportWordFromText(markdownText = '') {
  const state = gatherState();
  const contentHtml = markdownText
    ? sanitizeHtml(renderMarkdown(markdownText))
    : state.content_html;
  const effectiveCourse = course || (state.cover?.subject ? { name: state.cover.subject } : null);
  await exportAssignmentDocx({ ...assignment, ...state, content_html: contentHtml }, profileRef, effectiveCourse);
}

function renderChatMessages() {
  const box = document.getElementById('asg-chat-messages');
  if (!box) return;

  if (!chatHistory.length) {
    box.innerHTML = `
      <div class="text-center p-4" style="max-width:520px;margin:16px auto;">
        <div class="badge badge-primary mb-2">${icon('sparkles')} <span>${isFr() ? 'Assistant IA du Devoir' : 'Asistan IA Devwa a'}</span></div>
        <h3 class="text-base font-bold mb-1">${isFr() ? 'Dites à l’IA exactement ce que vous voulez' : 'Di IA a egzakteman sa w vle l ba ou'}</h3>
        <p class="text-xs muted mb-3">${isFr()
          ? 'Discutez comme sur ChatGPT : demandez un plan, la rédaction complète, une correction ou joignez un PDF/Word. Puis insérez dans votre devoir ou exportez en Word.'
          : 'Pale avè l menm jan ak ChatGPT : mande l plan, redaksyon konplè, koreksyon oswa mete yon PDF/Word. Apre sa, mete l nan devwa a oswa telechaje l an Word.'}</p>
        <div class="row-wrap" style="justify-content:center;gap:6px;" id="asg-starter-prompts">
          <button type="button" class="btn btn-xs btn-outline" data-starter="${esc(isFr() ? 'Rédige ce devoir au complet selon la consigne, avec une structure universitaire claire (Introduction, Développement, Conclusion).' : 'Ekri tout devwa sa a nèt selon konsiy la, ak yon bèl estrikti inivèsitè (Entwodiksyon, Devlopman, Konklizyon).')}">${isFr() ? 'Rédiger tout le devoir' : 'Ekri tout devwa a'}</button>
          <button type="button" class="btn btn-xs btn-outline" data-starter="${esc(isFr() ? 'Propose-moi un plan détaillé et les idées principales pour ce devoir.' : 'Ban mwen yon plan detaye ak lide prensipal yo pou devwa sa a.')}">${isFr() ? 'Faire un plan détaillé' : 'Fè yon plan detaye'}</button>
          <button type="button" class="btn btn-xs btn-outline" data-starter="${esc(isFr() ? 'Explique-moi simplement la consigne et comment répondre étape par étape.' : 'Eksplike m konsiy la senpman epi montre m kijan pou m reponn etap pa etap.')}">${isFr() ? 'Expliquer la consigne' : 'Eksplike konsiy la'}</button>
        </div>
      </div>
    `;
    box.querySelectorAll('[data-starter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const inp = document.getElementById('asg-chat-input');
        if (inp) {
          inp.value = btn.dataset.starter;
          sendChatPrompt();
        }
      });
    });
    icons(box);
    return;
  }

  box.innerHTML = chatHistory.map((msg, idx) => {
    if (msg.role === 'user') {
      return `
        <div style="display:flex;justify-content:flex-end;margin-bottom:12px;">
          <div class="p-3" style="max-width:85%;background:var(--c-navy, #1B2A4A);color:#fff;border-radius:14px 14px 4px 14px;font-size:0.92rem;line-height:1.5;white-space:pre-wrap;">${esc(msg.content)}</div>
        </div>
      `;
    }
    return `
      <div style="display:flex;flex-direction:column;align-items:flex-start;margin-bottom:14px;">
        <div class="card card-sm" style="width:100%;max-width:100%;background:var(--c-surface);border:1px solid var(--c-border);border-radius:14px 14px 14px 4px;">
          <div class="prose text-sm" style="line-height:1.6;">${sanitizeHtml(renderMarkdown(msg.content))}</div>
          <div class="row-wrap mt-3 pt-2" style="border-top:1px solid var(--c-border);gap:6px;">
            <button type="button" class="btn btn-xs btn-primary" data-msg-insert="${idx}">
              ${icon('plus')}<span>${isFr() ? 'Insérer dans le devoir' : 'Mete nan devwa a'}</span>
            </button>
            <button type="button" class="btn btn-xs btn-secondary" data-msg-replace="${idx}">
              ${icon('refresh-cw')}<span>${isFr() ? 'Remplacer le devoir' : 'Ranplase devwa a'}</span>
            </button>
            <button type="button" class="btn btn-xs btn-ghost" data-msg-copy="${idx}">
              ${icon('copy')}<span>${isFr() ? 'Copier' : 'Kopye'}</span>
            </button>
            <button type="button" class="btn btn-xs btn-ghost" data-msg-word="${idx}">
              ${icon('file-type')}<span>Word (.docx)</span>
            </button>
          </div>
        </div>
      </div>
    `;
  }).join('');

  box.querySelectorAll('[data-msg-insert]').forEach((b) => {
    b.addEventListener('click', () => {
      const m = chatHistory[Number(b.dataset.msgInsert)];
      if (m) insertAiIntoEditor(m.content, false);
    });
  });
  box.querySelectorAll('[data-msg-replace]').forEach((b) => {
    b.addEventListener('click', () => {
      const m = chatHistory[Number(b.dataset.msgReplace)];
      if (m) insertAiIntoEditor(m.content, true);
    });
  });
  box.querySelectorAll('[data-msg-copy]').forEach((b) => {
    b.addEventListener('click', () => {
      const m = chatHistory[Number(b.dataset.msgCopy)];
      if (m) copyTextToClipboard(m.content);
    });
  });
  box.querySelectorAll('[data-msg-word]').forEach((b) => {
    b.addEventListener('click', async () => {
      const m = chatHistory[Number(b.dataset.msgWord)];
      if (m) {
        setLoading(b, true);
        try { await exportWordFromText(m.content); }
        catch (err) { handleError(err); }
        finally { setLoading(b, false); }
      }
    });
  });

  icons(box);
  box.scrollTop = box.scrollHeight;
}

async function sendChatPrompt() {
  if (isSending) return;
  const input = document.getElementById('asg-chat-input');
  const sendBtn = document.getElementById('asg-chat-send-btn');
  const userMsg = (input?.value || '').trim();
  if (!userMsg) return;

  const displayMsg = attachedDocName ? `[📎 ${attachedDocName}]\n${userMsg}` : userMsg;
  chatHistory.push({ role: 'user', content: displayMsg });
  if (input) input.value = '';
  renderChatMessages();

  const box = document.getElementById('asg-chat-messages');
  const typingEl = document.createElement('div');
  typingEl.id = 'asg-chat-typing';
  typingEl.className = 'text-xs muted p-2';
  typingEl.innerHTML = `<span class="spinner" style="width:14px;height:14px;display:inline-block;vertical-align:middle;margin-right:6px;"></span>${isFr() ? 'L’IA réfléchit et rédige...' : 'IA a ap reflechi epi ekri...'}`;
  box?.appendChild(typingEl);
  if (box) box.scrollTop = box.scrollHeight;

  isSending = true;
  if (sendBtn) sendBtn.disabled = true;

  try {
    const cov = assignment.cover || {};
    const subjectName = course?.name || cov.subject || '';
    const profName = cov.professor || '';
    const currentDraft = getEditorPlainText();
    const instructions = document.getElementById('asg-inst-ed')?.value.trim() || assignment.instructions || '';

    let selectedBookContext = '';
    let selectedBookTitle = '';
    if (selectedSourceId === '__syllabus__' && courseSyllabusRaw?.raw_text) {
      selectedBookTitle = `Syllabus (${course?.name || 'Kou'})`;
      selectedBookContext = courseSyllabusRaw.raw_text.slice(0, 9000);
    } else if (selectedSourceId) {
      const bObj = availableBooks.find((b) => b.id === selectedSourceId);
      selectedBookTitle = bObj?.title || 'Dokiman / Liv';
      selectedBookContext = await fetchBookContextText({
        db,
        bookId: selectedSourceId,
        query: `${assignment.title} ${userMsg}`,
        maxChars: 9000,
      });
    }

    const contextParts = [
      `DEVOIR : ${assignment.title}`,
      subjectName ? `MATIÈRE / COURS : ${subjectName}` : '',
      profName ? `PROFESSEUR : ${profName}` : '',
      instructions ? `CONSIGNE DU DEVOIR :\n${instructions}` : '',
      selectedBookContext ? `SOURCE SÉLECTIONNÉE PAR L'ÉTUDIANT (${selectedBookTitle}) — CHERCHE ET BASE TA RÉPONSE DIRECTEMENT SUR CE CONTENU :\n${selectedBookContext}` : '',
      currentDraft ? `CONTENU ACTUEL DU DEVOIR (brouillon de l'étudiant) :\n${currentDraft.slice(0, 4000)}` : '',
      attachedDocText ? `DOCUMENT JOINT PAR L'ÉTUDIANT (${attachedDocName}) :\n${attachedDocText.slice(0, 6000)}` : '',
    ].filter(Boolean).join('\n\n');

    const res = await callEdge('tutor', {
      message: userMsg,
      mode: 'standard',
      scope: (selectedSourceId || assignment.course_id) ? 'faculty' : 'global',
      contextType: (selectedSourceId && selectedSourceId !== '__syllabus__') ? 'book' : 'assignment',
      contextId: (selectedSourceId && selectedSourceId !== '__syllabus__') ? selectedSourceId : assignment.id,
      contextText: contextParts,
      courseId: assignment.course_id || null,
      useLibrary: Boolean(selectedSourceId || assignment.course_id),
      faculty: profileRef?.faculty_id || 'general',
      level: profileRef?.level || 'L1',
      language: getLang(),
      history: chatHistory.slice(-10, -1).map((m) => ({ role: m.role, content: m.content })),
      saveHistory: false,
    });

    const reply = String(res?.reply || res?.text || '').trim();
    if (!reply) throw new Error(isFr() ? 'Réponse IA vide.' : 'Repons IA a vid.');

    chatHistory.push({ role: 'assistant', content: reply, provider: res?.provider || 'ai' });
    attachedDocText = '';
    attachedDocName = '';
    const attPill = document.getElementById('asg-chat-attachment-pill');
    if (attPill) attPill.hidden = true;

    renderChatMessages();
    saveAssignment(true);
  } catch (err) {
    chatHistory.pop(); // retire mesaj itilizatè a ki pa t pase a oswa kite l nan input la
    if (input && !input.value) input.value = userMsg;
    renderChatMessages();
    handleError(err);
  } finally {
    isSending = false;
    if (sendBtn) sendBtn.disabled = false;
    document.getElementById('asg-chat-typing')?.remove();
  }
}

async function handleChatAttachment(file) {
  if (!file) return;
  if (!checkFileSize(file, 'assignment')) return;
  const statusPill = document.getElementById('asg-chat-attachment-pill');
  const statusName = document.getElementById('asg-chat-attachment-name');
  if (statusPill && statusName) {
    statusPill.hidden = false;
    statusName.textContent = `${file.name} (...)`;
  }

  try {
    let text = '';
    const nameLower = file.name.toLowerCase();
    if (file.type === 'application/pdf' || nameLower.endsWith('.pdf')) {
      const pdfRes = await extractPdfText(file);
      text = pdfRes?.text || '';
    } else if (nameLower.endsWith('.docx') || nameLower.endsWith('.doc')) {
      text = await importFromWord(file);
    } else if (file.type.startsWith('image/')) {
      const reader = new FileReader();
      const b64 = await new Promise((resolve, reject) => {
        reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '');
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      const ocr = await ocrBoard({
        imagesBase64: [b64],
        language: getLang(),
        faculty: profileRef?.faculty_id,
        level: profileRef?.level,
      });
      text = ocr?.text || '';
    } else {
      text = await file.text();
    }

    if (!text.trim()) {
      throw new Error(isFr() ? 'Aucun texte lisible trouvé dans ce fichier.' : 'Pa gen tèks ki ka li nan fichye sa a.');
    }

    attachedDocText = text.trim();
    attachedDocName = file.name;
    if (statusName) statusName.textContent = `${file.name} (${attachedDocText.split(/\s+/).length} ${isFr() ? 'mots' : 'mo'})`;
    toast(isFr() ? 'Document prêt pour l’IA !' : 'Dokiman an pare pou IA a !', 'success');
  } catch (err) {
    attachedDocText = '';
    attachedDocName = '';
    if (statusPill) statusPill.hidden = true;
    handleError(err);
  }
}

async function initQuill() {
  try {
    loadStyle(CDN.quillCss);
    await loadScript(CDN.quillJs);
    quill = new window.Quill('#asg-quill', {
      theme: 'snow',
      placeholder: isFr() ? 'Le contenu de votre devoir apparaîtra ici...' : 'Kontni devwa w la ap parèt la...',
      modules: {
        toolbar: [
          [{ header: [1, 2, 3, false] }],
          ['bold', 'italic', 'underline', 'blockquote'],
          [{ list: 'ordered' }, { list: 'bullet' }],
          ['clean'],
        ],
      },
    });
    if (assignment.content_html) {
      quill.root.innerHTML = sanitizeHtml(assignment.content_html);
    }
    quill.on('text-change', updateWordBadge);
    updateWordBadge();
  } catch {
    const host = document.getElementById('asg-quill');
    if (host) {
      host.innerHTML = `<textarea class="textarea" id="asg-quill-fallback" rows="12">${esc(htmlToText(assignment.content_html || ''))}</textarea>`;
      host.querySelector('#asg-quill-fallback')?.addEventListener('input', updateWordBadge);
      updateWordBadge();
    }
  }
}

async function renderPage() {
  const root = document.getElementById('assignment-root');
  const cov = assignment.cover || {};
  const subjectLabel = course?.name || cov.subject || '';
  const profLabel = cov.professor || '';
  const todayStr = new Date().toLocaleDateString(isFr() ? 'fr-FR' : 'ht-HT');

  root.innerHTML = `
    <div class="page-head">
      <div>
        <div class="row-wrap mb-2" style="gap:6px;">
          <a class="btn btn-sm btn-ghost" href="./assignments.html">${icon('arrow-left')}<span>${esc(t('common.back'))}</span></a>
          ${subjectLabel ? `<span class="badge">${esc(subjectLabel)}</span>` : ''}
          ${profLabel ? `<span class="badge badge-info">Prof. ${esc(profLabel)}</span>` : ''}
          ${assignment.due_at ? `<span class="badge badge-warning">${esc(formatDate(assignment.due_at))}</span>` : ''}
        </div>
        <h1>${esc(assignment.title)}</h1>
      </div>
      <div class="page-head-actions">
        <button type="button" class="btn btn-secondary" id="asg-docx-btn">${icon('file-type')}<span>Word (.docx)</span></button>
        <button type="button" class="btn btn-secondary" id="asg-pdf-btn">${icon('file-text')}<span>PDF</span></button>
        <button type="button" class="btn btn-primary" id="asg-save-btn">${icon('save')}<span>${esc(t('common.save'))}</span></button>
      </div>
    </div>

    <div class="grid grid-main-side" style="align-items:start;">
      <!-- Kolòn 1 : ChatGPT IA pou Devwa a -->
      <section class="card" style="display:flex;flex-direction:column;min-height:540px;">
        <div class="row-between pb-3 mb-3" style="border-bottom:1px solid var(--c-border);flex-wrap:wrap;gap:8px;">
          <div class="row" style="gap:8px;align-items:center;">
            <span class="badge badge-primary font-bold">${icon('sparkles')} <span>${isFr() ? 'Assistant IA Devwa' : 'Asistan IA Devwa'}</span></span>
            <span class="text-xs muted">${isFr() ? 'Style ChatGPT — demandez exactement ce que vous voulez' : 'Stil ChatGPT — mande l egzakteman sa w vle'}</span>
          </div>
          <button type="button" class="btn btn-xs btn-ghost" id="asg-clear-chat-btn" title="${isFr() ? 'Nouvelle discussion' : 'Nouvo konvèsasyon'}">
            ${icon('rotate-cw')}<span>${isFr() ? 'Réinitialiser' : 'Rekòmanse'}</span>
          </button>
        </div>

        <details class="mb-2" style="background:var(--c-surface);padding:8px 12px;border-radius:var(--r-md);border:1px solid var(--c-border);">
          <summary class="text-xs font-bold cursor-pointer">${isFr() ? 'Consigne du devoir (modifiable)' : 'Konsiy devwa a (ou ka modifye l)'}</summary>
          <textarea class="textarea mt-2 text-sm" id="asg-inst-ed" rows="3" placeholder="${esc(t('assignments.prompt_instructions_ph'))}">${esc(assignment.instructions || '')}</textarea>
        </details>

        <!-- Seleksyon Syllabus / Liv / Dokiman Kou pou IA a chèche ladan l -->
        <div class="row-wrap mb-3 p-2" style="background:var(--c-surface);border:1px solid var(--c-border);border-radius:var(--r-md);gap:6px;align-items:center;">
          <span class="text-xs font-bold" style="white-space:nowrap;">${icon('book-open')} ${isFr() ? 'Source IA :' : 'Sous IA :'}</span>
          <select class="select flex-1" id="asg-source-select" style="min-width:170px;min-height:34px;padding:4px 28px 4px 10px;font-size:12px;">
            <option value="">${isFr() ? 'Aucun livre / syllabus (IA générale)' : 'Okenn liv / silabis (IA jeneral)'}</option>
          </select>
          <label class="btn btn-xs btn-secondary" style="cursor:pointer;white-space:nowrap;" title="${isFr() ? 'Ajouter un livre ou syllabus (PDF, Word, Texte)' : 'Ajoute yon liv oswa silabis (PDF, Word, Tèks)'}">
            ${icon('plus')}<span>${isFr() ? 'Ajouter Livre / Syllabus' : 'Ajoute Liv / Silabis'}</span>
            <input type="file" id="asg-add-source-file" accept=".pdf,.doc,.docx,.txt,image/*" style="display:none;">
          </label>
        </div>

        <div id="asg-chat-messages" style="flex:1;overflow-y:auto;max-height:460px;padding-right:4px;"></div>

        <div class="mt-3 pt-3" style="border-top:1px solid var(--c-border);">
          <div id="asg-chat-attachment-pill" class="mb-2" hidden>
            <span class="badge badge-info" style="display:inline-flex;align-items:center;gap:6px;">
              ${icon('paperclip')}
              <span id="asg-chat-attachment-name"></span>
              <button type="button" id="asg-chat-attachment-clear" style="background:none;border:none;color:inherit;cursor:pointer;font-weight:700;">&times;</button>
            </span>
          </div>
          <div class="row" style="gap:8px;align-items:flex-end;">
            <label class="btn btn-secondary btn-icon" title="${isFr() ? 'Joindre PDF, Word, Texte ou Photo' : 'Mete PDF, Word, Tèks oswa Foto'}" style="cursor:pointer;flex-shrink:0;">
              ${icon('paperclip')}
              <input type="file" id="asg-chat-file" accept=".pdf,.doc,.docx,.txt,image/*" style="display:none;">
            </label>
            <textarea class="textarea flex-1" id="asg-chat-input" rows="2" placeholder="${isFr() ? 'Écrivez exactement ce que vous voulez que l’IA fasse pour ce devoir...' : 'Ekri egzakteman sa w vle IA a fè pou devwa sa a...'}" style="min-height:44px;resize:vertical;"></textarea>
            <button type="button" class="btn btn-primary" id="asg-chat-send-btn" style="flex-shrink:0;height:44px;">
              ${icon('send')}<span>${isFr() ? 'Envoyer' : 'Voye'}</span>
            </button>
          </div>
        </div>
      </section>

      <!-- Kolòn 2 : Nòt Devwa a (Li menm) + Ekspòtasyon Word + Paj kouvèti -->
      <div class="stack">
        <section class="card">
          <div class="row-between mb-3" style="flex-wrap:wrap;gap:8px;">
            <div>
              <h2 class="text-base font-bold mb-0">${isFr() ? 'Mon Devoir (Note finale)' : 'Devwa mwen an (Nòt final la)'}</h2>
              <span class="text-xs muted">${isFr() ? 'Tout ce que vous insérez depuis l’IA arrive ici.' : 'Tout sa w mete depi IA a vin isit la.'}</span>
            </div>
            <span class="badge" id="asg-editor-words">0 ${isFr() ? 'mots' : 'mo'}</span>
          </div>

          <div id="asg-quill"></div>

          <div class="row-wrap mt-3 pt-3" style="border-top:1px solid var(--c-border);gap:8px;">
            <button type="button" class="btn btn-primary btn-sm" id="asg-editor-docx-btn">${icon('file-type')}<span>${isFr() ? 'Télécharger en Word (.docx)' : 'Telechaje an Word (.docx)'}</span></button>
            <button type="button" class="btn btn-secondary btn-sm" id="asg-editor-pdf-btn">${icon('file-text')}<span>${isFr() ? 'Télécharger en PDF' : 'Telechaje an PDF'}</span></button>
          </div>
        </section>

        <section class="card">
          <div class="field mb-3">
            <label for="asg-status">${isFr() ? 'Statut du devoir' : 'Estati devwa a'}</label>
            <select class="select" id="asg-status">
              <option value="todo" ${assignment.status === 'todo' ? 'selected' : ''}>${esc(t('assignments.status_todo'))}</option>
              <option value="in_progress" ${assignment.status === 'in_progress' ? 'selected' : ''}>${esc(t('assignments.status_in_progress'))}</option>
              <option value="done" ${assignment.status === 'done' ? 'selected' : ''}>${esc(t('assignments.status_done'))}</option>
              <option value="submitted" ${assignment.status === 'submitted' ? 'selected' : ''}>${esc(t('assignments.status_submitted'))}</option>
            </select>
          </div>

          <details>
            <summary class="text-sm font-bold cursor-pointer">${icon('file-text')} ${esc(t('assignments.cover_title'))} (Word / PDF)</summary>
            <div class="stack-sm mt-3">
              <div class="field">
                <label for="cov-tpl">${esc(t('assignments.cover_tpl'))}</label>
                <select class="select" id="cov-tpl">
                  <option value="classique" ${cov.template === 'classique' ? 'selected' : ''}>Classique</option>
                  <option value="moderne" ${cov.template === 'moderne' ? 'selected' : ''}>Moderne</option>
                  <option value="sobre" ${cov.template === 'sobre' ? 'selected' : ''}>Sobre</option>
                </select>
              </div>
              <div class="field"><label for="cov-uni">${esc(t('assignments.cover_uni'))}</label><input class="input" id="cov-uni" value="${esc(cov.university || profileRef?.university || '')}"></div>
              <div class="field"><label for="cov-fac">${esc(t('assignments.cover_fac'))}</label><input class="input" id="cov-fac" value="${esc(cov.faculty || profileRef?.faculty?.name_fr || '')}"></div>
              <div class="field"><label for="cov-subj">${isFr() ? 'Matière / Cours' : 'Matyè / Kou'}</label><input class="input" id="cov-subj" value="${esc(cov.subject || course?.name || '')}"></div>
              <div class="field"><label for="cov-prof">${esc(t('assignments.cover_prof'))}</label><input class="input" id="cov-prof" value="${esc(cov.professor || course?.professor || '')}"></div>
              <div class="field"><label for="cov-stu">${esc(t('assignments.cover_stu'))}</label><input class="input" id="cov-stu" value="${esc(cov.student || profileRef?.full_name || '')}"></div>
              <div class="form-row">
                <div class="field"><label for="cov-lvl">${esc(t('assignments.cover_lvl'))}</label><input class="input" id="cov-lvl" value="${esc(cov.level || profileRef?.level || 'L1')}"></div>
                <div class="field"><label for="cov-date">${esc(t('assignments.cover_date'))}</label><input class="input" id="cov-date" value="${esc(cov.date || todayStr)}"></div>
              </div>
            </div>
          </details>
        </section>
      </div>
    </div>
  `;

  icons(root);
  await initQuill();
  renderChatMessages();

  const populateSourceSelect = () => {
    const sel = document.getElementById('asg-source-select');
    if (!sel) return;
    const opts = [`<option value="">${isFr() ? 'Aucun livre / syllabus (IA générale)' : 'Okenn liv / silabis (IA jeneral)'}</option>`];
    if (courseSyllabusRaw?.raw_text) {
      opts.push(`<option value="__syllabus__">📘 ${isFr() ? 'Syllabus du cours' : 'Silabis Kou a'}</option>`);
    }
    if (courseDocs.length) {
      opts.push(`<optgroup label="${isFr() ? 'Documents du cours' : 'Dokiman kou sa a'}">`);
      courseDocs.forEach((b) => {
        opts.push(`<option value="${esc(b.id)}">📄 ${esc(b.title)}</option>`);
      });
      opts.push('</optgroup>');
    }
    const otherBooks = availableBooks.filter((b) => !courseDocs.some((cd) => cd.id === b.id));
    if (otherBooks.length) {
      opts.push(`<optgroup label="${isFr() ? 'Livres & Bibliothèque' : 'Liv & Bibliyotèk'}">`);
      otherBooks.forEach((b) => {
        opts.push(`<option value="${esc(b.id)}">📚 ${esc(b.title)}</option>`);
      });
      opts.push('</optgroup>');
    }
    sel.innerHTML = opts.join('');
    if (selectedSourceId) sel.value = selectedSourceId;
  };
  populateSourceSelect();

  document.getElementById('asg-source-select')?.addEventListener('change', (e) => {
    selectedSourceId = e.target.value;
  });

  document.getElementById('asg-add-source-file')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      toast(isFr() ? 'Lecture et indexation du document...' : 'Ap li epi endekse dokiman an...', 'info');
      const text = await extractTextFromAnyFile(file, {
        language: getLang(),
        faculty: profileRef?.faculty_id || '',
        level: profileRef?.level || 'L1',
      });
      if (!text) throw new Error(isFr() ? 'Aucun texte trouvé.' : 'Pa gen tèks nan fichye sa a.');
      const { book } = await saveCourseDocumentToLibrary({
        db,
        userId: userRef.id,
        courseId: assignment.course_id || null,
        title: file.name.replace(/\.[^.]+$/, ''),
        rawText: text,
        docKind: 'livre',
        facultyId: profileRef?.faculty_id || null,
        language: getLang(),
        mime: file.type,
        sizeBytes: file.size,
      });
      availableBooks.unshift(book);
      if (assignment.course_id) courseDocs.unshift(book);
      selectedSourceId = book.id;
      populateSourceSelect();
      toast(isFr() ? 'Livre / Syllabus ajouté et sélectionné pour l’IA !' : 'Liv / Silabis ajoute epi chwazi pou IA a !', 'success');
    } catch (err) {
      handleError(err);
    } finally {
      e.target.value = '';
    }
  });

  document.getElementById('asg-chat-send-btn')?.addEventListener('click', sendChatPrompt);
  document.getElementById('asg-chat-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendChatPrompt();
    }
  });
  document.getElementById('asg-chat-file')?.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (file) handleChatAttachment(file);
    e.target.value = '';
  });
  document.getElementById('asg-chat-attachment-clear')?.addEventListener('click', () => {
    attachedDocText = '';
    attachedDocName = '';
    const pill = document.getElementById('asg-chat-attachment-pill');
    if (pill) pill.hidden = true;
  });
  document.getElementById('asg-clear-chat-btn')?.addEventListener('click', () => {
    chatHistory = [];
    renderChatMessages();
    saveAssignment(true);
  });

  document.getElementById('asg-save-btn')?.addEventListener('click', () => saveAssignment(false));

  const runDocxExport = async (btn) => {
    setLoading(btn, true);
    try { await exportWordFromText(); }
    catch (err) { handleError(err); }
    finally { setLoading(btn, false); }
  };
  const runPdfExport = async (btn) => {
    setLoading(btn, true);
    try {
      const state = gatherState();
      const effectiveCourse = course || (state.cover?.subject ? { name: state.cover.subject } : null);
      await exportAssignmentPdf({ ...assignment, ...state }, profileRef, effectiveCourse);
    } catch (err) {
      handleError(err);
    } finally {
      setLoading(btn, false);
    }
  };

  document.getElementById('asg-docx-btn')?.addEventListener('click', (e) => runDocxExport(e.currentTarget));
  document.getElementById('asg-editor-docx-btn')?.addEventListener('click', (e) => runDocxExport(e.currentTarget));
  document.getElementById('asg-pdf-btn')?.addEventListener('click', (e) => runPdfExport(e.currentTarget));
  document.getElementById('asg-editor-pdf-btn')?.addEventListener('click', (e) => runPdfExport(e.currentTarget));
}

(async () => {
  const { user, profile } = await requireAuth();
  userRef = user;
  profileRef = profile;

  const id = getParam('id');
  await initAppChrome({ profile, user, active: 'assignments' });
  pageEnter();

  if (!isUuid(id)) {
    document.getElementById('assignment-root').innerHTML = `<div class="alert alert-error">${esc(t('errors.not_found'))}</div>`;
    return;
  }

  const cachedAsg = await cacheGet(`assignment_${id}`);
  if (cachedAsg?.assignment && !navigator.onLine) {
    assignment = cachedAsg.assignment;
    course = cachedAsg.course || null;
  } else {
    try {
      const { data, error } = await db.from('pran_not_assignments').select('*').eq('id', id).maybeSingle();
      if (error || !data) throw error || new Error('not_found');
      assignment = data;

      if (assignment.course_id) {
        const { data: c } = await db.from('pran_not_courses').select('*').eq('id', assignment.course_id).maybeSingle();
        course = c;
      }
      try {
        const docsRes = await fetchAvailableBooksAndCourseDocs({ db, userId: user.id, courseId: assignment.course_id || null });
        availableBooks = docsRes.allBooks || [];
        courseDocs = docsRes.courseDocs || [];
        courseSyllabusRaw = docsRes.syllabusRaw || null;
        const preBook = getParam('book');
        if (preBook) selectedSourceId = preBook;
        else if (courseDocs.length) selectedSourceId = courseDocs[0].id;
        else if (courseSyllabusRaw) selectedSourceId = '__syllabus__';
      } catch { /* optionnel */ }
      await cacheSet(`assignment_${id}`, { assignment, course });
    } catch {
      if (cachedAsg?.assignment) {
        assignment = cachedAsg.assignment;
        course = cachedAsg.course || null;
      } else {
        document.getElementById('assignment-root').innerHTML = `<div class="alert alert-error">${esc(t('errors.not_found'))}</div>`;
        return;
      }
    }
  }

  if (Array.isArray(assignment.plan?.chat_history)) {
    chatHistory = assignment.plan.chat_history;
  }

  setTutorContext({
    contextType: 'assignment',
    contextId: assignment.id,
    contextTitle: assignment.title,
    contextText: `Devwa: ${assignment.title}\nEnstriksyon: ${assignment.instructions || ''}`,
    courseId: assignment.course_id,
  });

  await renderPage();
})();
