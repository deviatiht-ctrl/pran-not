import { t } from './i18n.js';
import { htmlToText } from './utils.js';

export function getLocalStorageDrafts(coursesMap = new Map()) {
  const drafts = [];
  const resolveTitle = (rawTitle, courseId, sampleText = '') => {
    if (rawTitle && rawTitle.trim()) return rawTitle.trim();
    if (courseId && coursesMap.has(courseId)) {
      return `${coursesMap.get(courseId).name} (Bwouyon)`;
    }
    const cleanSample = (sampleText || '').replace(/<[^>]+>/g, '').trim();
    const firstLine = cleanSample.split('\n')[0].trim();
    if (firstLine && firstLine.length > 2 && firstLine.length < 90) {
      return `${firstLine} (Bwouyon)`;
    }
    return t('notes.status_draft_unfinished');
  };

  try {
    const rawCapture = localStorage.getItem('prannot_note_capture_draft');
    if (rawCapture) {
      const d = JSON.parse(rawCapture);
      const cleanRaw = (d?.rawText || '').trim();
      const cleanHtml = (d?.quillHtml || '').trim();
      const strippedHtml = cleanHtml ? htmlToText(cleanHtml).trim() : '';
      const hasContent = Boolean(d?.title?.trim() || cleanRaw || strippedHtml || d?.structuredData);
      if (hasContent) {
        const title = resolveTitle(d?.title, d?.courseId, cleanRaw || strippedHtml);
        drafts.push({
          id: 'draft:capture',
          title,
          summary: cleanRaw ? cleanRaw.slice(0, 200) : (strippedHtml ? strippedHtml.slice(0, 200) : t('notes.local_draft_item')),
          content_text: cleanRaw || strippedHtml || '',
          course_id: d.courseId || null,
          capture_mode: d.currentMode || 'text',
          status: 'draft',
          is_pinned: false,
          is_local_draft: true,
          draft_target: './note-capture.html',
          created_at: new Date(d.savedAt || Date.now()).toISOString(),
          updated_at: new Date(d.savedAt || Date.now()).toISOString(),
        });
      }
    }
  } catch {}

  try {
    const rawLive = localStorage.getItem('prannot.liveClassDraft');
    if (rawLive) {
      const d = JSON.parse(rawLive);
      const cleanBody = (d?.body || '').trim();
      const cleanThoughts = (d?.thoughts || '').trim();
      const hasHw = Array.isArray(d?.homework) && d.homework.length > 0;
      const hasContent = Boolean(d?.title?.trim() || cleanBody || cleanThoughts || hasHw);
      if (hasContent) {
        const fullText = [cleanBody, cleanThoughts ? `Panse: ${cleanThoughts}` : ''].filter(Boolean).join('\n\n');
        const title = resolveTitle(d?.title, d?.courseId, fullText);
        drafts.push({
          id: 'draft:live',
          title,
          summary: fullText ? fullText.slice(0, 200) : (hasHw ? `${d.homework.length} devwa an kou` : 'Kou an dirèk'),
          content_text: fullText || '',
          course_id: d.courseId || null,
          capture_mode: 'audio',
          status: 'draft',
          is_pinned: false,
          is_local_draft: true,
          draft_target: `./live-class.html?course=${encodeURIComponent(d.courseId || '')}&restore=1`,
          created_at: new Date(d.savedAt || Date.now()).toISOString(),
          updated_at: new Date(d.savedAt || Date.now()).toISOString(),
        });
      }
    }
  } catch {}

  // Bwouyon achive ki te sove nan memwa
  try {
    const rawHist = localStorage.getItem('prannot.draft_history');
    if (rawHist) {
      const hist = JSON.parse(rawHist);
      if (Array.isArray(hist)) {
        hist.forEach((d, idx) => {
          const cleanRaw = (d?.rawText || d?.body || '').trim();
          const cleanThoughts = (d?.thoughts || '').trim();
          const fullText = [cleanRaw, cleanThoughts ? `Panse: ${cleanThoughts}` : ''].filter(Boolean).join('\n\n');
          const cleanHtml = (d?.quillHtml || '').trim();
          const strippedHtml = cleanHtml ? htmlToText(cleanHtml).trim() : '';
          const hasContent = Boolean(d?.title?.trim() || fullText || strippedHtml);
          if (hasContent) {
            const isLive = d?.source === 'live' || d?.kind === 'live';
            const title = resolveTitle(d?.title, d?.courseId, fullText || strippedHtml);
            drafts.push({
              id: `draft:hist:${idx}`,
              title,
              summary: fullText ? fullText.slice(0, 200) : (strippedHtml ? strippedHtml.slice(0, 200) : 'Bwouyon achive'),
              content_text: fullText || strippedHtml || '',
              course_id: d.courseId || null,
              capture_mode: isLive ? 'audio' : (d.currentMode || 'text'),
              status: 'draft',
              is_pinned: false,
              is_local_draft: true,
              draft_target: isLive
                ? `./live-class.html?course=${encodeURIComponent(d.courseId || '')}&histIdx=${idx}`
                : `./note-capture.html?restoreDraft=${encodeURIComponent(`draft:hist:${idx}`)}`,
              created_at: new Date(d.archivedAt || d.savedAt || Date.now()).toISOString(),
              updated_at: new Date(d.archivedAt || d.savedAt || Date.now()).toISOString(),
            });
          }
        });
      }
    }
  } catch {}

  // Tcheke nenpòt lòt kle ki gen rapò ak bwouyon
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || k === 'prannot_note_capture_draft' || k === 'prannot.liveClassDraft' || k === 'prannot.draft_history') continue;
      if (k.toLowerCase().includes('draft') || k.toLowerCase().includes('brouillon') || k.toLowerCase().includes('not_capture')) {
        const val = localStorage.getItem(k);
        if (val && val.startsWith('{')) {
          try {
            const parsed = JSON.parse(val);
            const text = (parsed.rawText || parsed.body || parsed.quillHtml || parsed.content || '').trim();
            if (text || parsed.title) {
              const title = resolveTitle(parsed.title, parsed.courseId, text);
              drafts.push({
                id: `draft:other:${k}`,
                title,
                summary: text.slice(0, 200),
                content_text: text,
                course_id: parsed.courseId || null,
                capture_mode: 'text',
                status: 'draft',
                is_pinned: false,
                is_local_draft: true,
                draft_target: `./note-capture.html?restoreDraft=${encodeURIComponent(`draft:other:${k}`)}`,
                created_at: new Date(parsed.savedAt || Date.now()).toISOString(),
                updated_at: new Date(parsed.savedAt || Date.now()).toISOString(),
              });
            }
          } catch {}
        }
      }
    }
  } catch {}

  return drafts;
}

