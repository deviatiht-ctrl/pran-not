/* =====================================================================
   PRAN NÒT - course-docs.js
   Gestion partagée des documents de cours (Syllabus, Livres, Supports)
   stockés dans pran_not_library_books + pran_not_library_chunks pour que
   l'IA puisse chercher directement dedans (Devoirs, Notes, Cours, Recherche).
   ===================================================================== */
import { extractPdfText } from './utils.js';
import { ocrBoard } from './ai.js';
import { importFromWord } from './export.js';

/** Extrait le texte lisible d'un fichier PDF, Word, Image (OCR) ou Texte. */
export async function extractTextFromAnyFile(file, { language = 'fr', faculty = '', level = 'L1' } = {}) {
  if (!file) return '';
  const nameLower = String(file.name || '').toLowerCase();
  if (file.type === 'application/pdf' || nameLower.endsWith('.pdf')) {
    const res = await extractPdfText(file);
    return String(res?.text || '').trim();
  }
  if (nameLower.endsWith('.docx') || nameLower.endsWith('.doc')) {
    return String((await importFromWord(file)) || '').trim();
  }
  if (file.type?.startsWith('image/')) {
    const b64 = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '');
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
    const ocr = await ocrBoard({ imagesBase64: [b64], language, faculty, level });
    return String(ocr?.text || '').trim();
  }
  return String((await file.text()) || '').trim();
}

/** Découpe un texte long en blocs exploitables par la recherche RAG / IA. */
export function chunkDocumentText(rawText, chunkSize = 1800) {
  const clean = String(rawText || '').replace(/\r\n/g, '\n').trim();
  if (!clean) return [];
  const paragraphs = clean.split(/\n{2,}/);
  const chunks = [];
  let current = '';

  for (const p of paragraphs) {
    if ((current.length + p.length + 2) <= chunkSize) {
      current = current ? `${current}\n\n${p}` : p;
    } else {
      if (current) chunks.push(current);
      if (p.length <= chunkSize) {
        current = p;
      } else {
        for (let i = 0; i < p.length; i += chunkSize) {
          chunks.push(p.slice(i, i + chunkSize));
        }
        current = '';
      }
    }
  }
  if (current) chunks.push(current);
  return chunks.slice(0, 120);
}

/** Enregistre un Syllabus, Livre ou Document de cours dans la bibliothèque indexée. */
export async function saveCourseDocumentToLibrary({
  db,
  userId,
  courseId = null,
  title,
  rawText,
  docKind = 'support', // 'syllabus' | 'livre' | 'support'
  facultyId = null,
  language = 'fr',
  mime = 'text/plain',
  sizeBytes = 0,
}) {
  const cleanText = String(rawText || '').trim();
  if (!cleanText) throw new Error('Tèks dokiman an vid.');

  const safeTitle = String(title || 'Dokiman kou').trim().slice(0, 235);
  const safeLang = ['ht', 'fr', 'mix', 'en'].includes(language) ? language : 'fr';
  const tags = [`kind:${docKind}`];
  if (courseId) tags.push(`course:${courseId}`);

  const descMap = {
    syllabus: 'Syllabus du cours',
    livre: 'Livre / Manuel de référence',
    support: 'Document & support de cours',
  };

  const { data: book, error: bookErr } = await db
    .from('pran_not_library_books')
    .insert({
      user_id: userId,
      scope: 'personal',
      faculty_id: facultyId || null,
      category: docKind === 'livre' ? 'manuel' : 'autre',
      title: safeTitle,
      language: safeLang,
      description: descMap[docKind] || descMap.support,
      summary: cleanText.slice(0, 450),
      mime: mime || 'text/plain',
      size_bytes: sizeBytes || cleanText.length,
      tags,
      metadata: {
        course_id: courseId || null,
        doc_kind: docKind,
      },
    })
    .select()
    .single();

  if (bookErr) throw bookErr;

  const parts = chunkDocumentText(cleanText, 1800);
  if (parts.length) {
    const rows = parts.map((content, idx) => ({
      book_id: book.id,
      user_id: userId,
      scope: 'personal',
      chunk_index: idx,
      section_label: `${safeTitle} — Seksyon ${idx + 1}`,
      page_number: idx + 1,
      content,
    }));
    const { error: chunkErr } = await db.from('pran_not_library_chunks').insert(rows);
    if (chunkErr) console.warn('[course-docs] chunk insert warning:', chunkErr);
  }

  return { book, chunkCount: parts.length };
}

/** Charge les documents liés à un cours + livres personnels/officiels. */
export async function fetchAvailableBooksAndCourseDocs({ db, userId, courseId = null }) {
  const { data: books } = await db
    .from('pran_not_library_books')
    .select('id, title, author, category, scope, tags, metadata, summary, chunk_count, created_at')
    .or(`user_id.eq.${userId},scope.eq.official`)
    .order('created_at', { ascending: false })
    .limit(80);

  const allBooks = Array.isArray(books) ? books : [];
  const courseDocs = courseId
    ? allBooks.filter((b) => b.metadata?.course_id === courseId || (Array.isArray(b.tags) && b.tags.includes(`course:${courseId}`)))
    : [];

  let syllabusRaw = null;
  if (courseId) {
    const { data: syl } = await db
      .from('pran_not_syllabi')
      .select('id, raw_text, analysis, created_at')
      .eq('course_id', courseId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (syl?.raw_text) syllabusRaw = syl;
  }

  return { allBooks, courseDocs, syllabusRaw };
}

/** Récupère les passages pertinents d'un livre ou document pour l'IA. */
export async function fetchBookContextText({ db, bookId, query = '', maxChars = 9000 }) {
  if (!bookId) return '';
  const { data: chunks } = await db
    .from('pran_not_library_chunks')
    .select('chunk_index, section_label, page_number, content')
    .eq('book_id', bookId)
    .order('chunk_index', { ascending: true })
    .limit(60);

  if (!Array.isArray(chunks) || !chunks.length) return '';

  const words = String(query || '')
    .toLowerCase()
    .split(/\s+/)
    .map((w) => w.replace(/[^a-z0-9à-öø-ÿ]/gi, ''))
    .filter((w) => w.length > 3);

  const scored = chunks.map((c) => {
    const txt = `${c.section_label || ''} ${c.content || ''}`.toLowerCase();
    let score = c.chunk_index === 0 ? 1 : 0;
    for (const w of words) {
      if (txt.includes(w)) score += 2;
    }
    return { ...c, score };
  });

  scored.sort((a, b) => b.score - a.score || a.chunk_index - b.chunk_index);

  let out = '';
  for (const c of scored) {
    const block = `[${c.section_label || `P. ${c.page_number || c.chunk_index + 1}`}]\n${c.content}\n\n`;
    if (out.length + block.length > maxChars) break;
    out += block;
  }
  return out.trim();
}
