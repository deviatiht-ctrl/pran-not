/* =====================================================================
   PRAN NÒT - ai.js
   Passerelle client vers les Edge Functions IA de Supabase.
   AUCUNE clé API IA côté client.
   ===================================================================== */
import { FUNCTIONS_URL, SUPABASE_ANON_KEY } from './supabase.js';
import { t, getLang } from './i18n.js';

/** Erreur typée retournée par les fonctions IA. */
export class AiError extends Error {
  constructor(code, message, status = 500) {
    super(message);
    this.code = code;
    this.userMessage = message;
    this.status = status;
  }
}

/**
 * Appelle une Edge Function Supabase authentifiée.
 * @param {string} fnName
 * @param {object} body
 */
export async function callEdge(fnName, body = {}) {
  if (!navigator.onLine) {
    throw new AiError('offline', t('errors.offline'), 0);
  }
  const db = window.db;
  const { data } = await db.auth.getSession();
  let token = data?.session?.access_token;
  if (!token) {
    const refreshed = await db.auth.refreshSession().catch(() => null);
    token = refreshed?.data?.session?.access_token;
  }
  if (!token) {
    throw new AiError('not_authenticated', t('errors.session_expired'), 401);
  }

  const sendReq = async (bearerToken) => {
    try {
      return await fetch(`${FUNCTIONS_URL}/${fnName}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${bearerToken}`,
          apikey: SUPABASE_ANON_KEY,
        },
        body: JSON.stringify(body),
      });
    } catch {
      throw new AiError('network', t('errors.network'), 0);
    }
  };

  let res = await sendReq(token);
  if (res.status === 401) {
    const refreshed = await db.auth.refreshSession().catch(() => null);
    const nextToken = refreshed?.data?.session?.access_token;
    if (nextToken && nextToken !== token) {
      res = await sendReq(nextToken);
    }
  }

  let json = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }

  if (!res.ok) {
    const code = json?.code || (res.status === 429 ? 'quota_exceeded' : 'ai_error');
    const msg = json?.message || (code === 'quota_exceeded' ? t('errors.quota') : t('errors.ai_unavailable'));
    throw new AiError(code, msg, res.status);
  }

  return json;
}

/** Appel générique à ai-gateway. */
export async function aiGateway({ task, faculty = 'autre', level = 'L1', language, payload = {} }) {
  return callEdge('ai-gateway', {
    task,
    faculty,
    level,
    language: language || getLang(),
    payload,
  });
}

/** Nettoie et répare une chaîne JSON issue d'un LLM pour éviter toute SyntaxError */
export function cleanAndParseJsonClient(raw) {
  if (!raw) return null;
  if (typeof raw === 'object') return raw;
  let str = String(raw).trim();

  // 1. Essai direct
  try {
    return JSON.parse(str);
  } catch { /* suite */ }

  // 2. Extraire bloc markdown ```json ... ```
  if (str.includes('```')) {
    const fencedMatch = str.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fencedMatch && fencedMatch[1]) {
      str = fencedMatch[1].trim();
      try {
        return JSON.parse(str);
      } catch { /* suite */ }
    } else {
      str = str.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
    }
  }

  // 3. Délimiter premier et dernier crochet ou accolade
  const firstObj = str.indexOf('{');
  const firstArr = str.indexOf('[');
  let start = -1;
  let end = -1;
  if (firstObj !== -1 && (firstArr === -1 || firstObj < firstArr)) {
    start = firstObj;
    end = str.lastIndexOf('}');
  } else if (firstArr !== -1) {
    start = firstArr;
    end = str.lastIndexOf(']');
  }
  if (start !== -1 && end > start) {
    str = str.slice(start, end + 1);
  } else if (start !== -1) {
    str = str.slice(start);
  }

  // 4. Normaliser guillemets typographiques
  str = str.replace(/[\u201C\u201D\u201E\u201F\u00AB\u00BB]/g, '"');
  str = str.replace(/[\u2018\u2019]/g, "'");

  // 5. Supprimer commentaires JS // et /* */
  str = str.replace(/\/\/[^\n\r]*/g, '');
  str = str.replace(/\/\*[\s\S]*?\*\//g, '');

  // 6. Échapper les sauts de ligne et tabulations non échappés à l'intérieur des chaînes
  let inString = false;
  let escaped = false;
  let repaired = '';
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (escaped) {
      repaired += ch;
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      repaired += ch;
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      repaired += ch;
      continue;
    }
    if (inString) {
      if (ch === '\n') {
        repaired += '\\n';
        continue;
      }
      if (ch === '\r') continue;
      if (ch === '\t') {
        repaired += '\\t';
        continue;
      }
      if (ch.charCodeAt(0) < 32) continue;
    }
    repaired += ch;
  }

  // 7. Supprimer les virgules traînantes avant } ou ]
  repaired = repaired.replace(/,\s*([}\]])/g, '$1');

  // 8. Équilibrer les accolades/crochets non fermés
  const stack = [];
  inString = false;
  escaped = false;
  for (let i = 0; i < repaired.length; i++) {
    const ch = repaired[i];
    if (escaped) { escaped = false; continue; }
    if (ch === '\\') { escaped = true; continue; }
    if (ch === '"') { inString = !inString; continue; }
    if (!inString) {
      if (ch === '{' || ch === '[') stack.push(ch);
      else if (ch === '}' && stack[stack.length - 1] === '{') stack.pop();
      else if (ch === ']' && stack[stack.length - 1] === '[') stack.pop();
    }
  }
  if (inString) repaired += '"';
  repaired = repaired.replace(/,\s*$/, '');
  while (stack.length > 0) {
    const top = stack.pop();
    repaired += top === '{' ? '}' : ']';
  }

  try {
    return JSON.parse(repaired);
  } catch (err) {
    console.warn('[cleanAndParseJsonClient] JSON parse failed after repair:', err, repaired.slice(0, 160));
    return null;
  }
}

/** OCR de photos de tableau / cahier (base64 JPEG compressées). */
export async function ocrBoard({ imagesBase64, language, faculty, level, noteId } = {}) {
  return callEdge('ocr-board', {
    imagesBase64,
    language: language || getLang(),
    faculty,
    level,
    noteId,
  });
}

/** Transcription audio haute fidélité (Whisper large-v3 + Gemini audio) créole / français / mélange. */
export async function transcribeAudio({
  audioBase64,
  mimeType = 'audio/webm',
  language,
  noteId,
  chunkIndex = 0,
  mode = 'detailed',
  courseName = '',
  faculty = '',
  previousContext = '',
} = {}) {
  return callEdge('transcribe', {
    audioBase64,
    mimeType,
    language: language || getLang(),
    noteId,
    chunkIndex,
    mode,
    courseName,
    faculty,
    previousContext,
  });
}

/**
 * Détecte si un texte est principalement rédigé en français
 */
export function isClearlyFrench(text) {
  if (!text || typeof text !== 'string') return false;
  const sample = text.replace(/<[^>]+>/g, ' ').toLowerCase();
  const frMatches = sample.match(/\b(le|la|les|des|un|une|dans|pour|avec|sont|cette|ces|nous|vous|leur|leurs|comme|qui|que|quoi|est|fait|faire|aussi|mais|donc|alors|ainsi|selon|entre|cours|notre|votre)\b/g);
  const htMatches = sample.match(/\b(nan|sou|ak|pou|ki|yo|sa|sa a|sa yo|nou|li|yon|kèk|men|paske|lè|fè|tout|gen|genyen|kou|kou a|pwofesè|pwofesè a|ap|te|pral|konprann|byen|klè|se|pa)\b/g);
  const frCount = frMatches ? frMatches.length : 0;
  const htCount = htMatches ? htMatches.length : 0;
  return frCount >= 5 && frCount > (htCount * 1.5);
}

/**
 * Détecte si un texte est principalement rédigé en créole haïtien
 */
export function isClearlyHaitianCreole(text) {
  if (!text || typeof text !== 'string') return false;
  const sample = text.replace(/<[^>]+>/g, ' ').toLowerCase();
  const htMatches = sample.match(/\b(nan|sou|ak|pou|ki|yo|sa|sa a|sa yo|nou|li|yon|kèk|men|paske|lè|fè|tout|gen|genyen|kou|kou a|pwofesè|pwofesè a|ap|te|pral|konprann|byen|klè|se|pa)\b/g);
  return (htMatches ? htMatches.length : 0) >= 3;
}

/**
 * Génère un résumé en créole court, simple, direct et très facile à comprendre (4 à 6 phrases avec points clés).
 * Évite les longs blocs théoriques indigestes.
 */
export function makeSimpleCreoleSummary(text, title = '') {
  const cleanTitle = title || 'Kou sa a';
  const cleanText = String(text || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

  // Si le texte est déjà court (moins de 75 mots), en créole et bien aéré, le renvoyer
  if (cleanText.length > 30 && cleanText.length < 320 && isClearlyHaitianCreole(cleanText) && !isClearlyFrench(cleanText)) {
    return cleanText;
  }

  // Si le texte est français, ne JAMAIS injecter des phrases françaises dans le résumé créole
  if (isClearlyFrench(cleanText)) {
    return `Kou sa a konsantre sou "${cleanTitle}".\n\nEsansyèl sa pou w konprann :\n• Pwen kle : Pwofesè a prezante nosyon ak règ fondamantal sou "${cleanTitle}".\n• Objektif : Konprann mekanis yo ak kijan pou w aplike yo nan egzèsis ak egzamen.\n• Konsèy : Gade vèsyon konplè an Kreyòl la anba a pou w wè tout eksplikasyon ak egzanp yo.`;
  }

  // Découper en phrases pour extraire les idées essentielles (déjà créole ou neutre)
  const sentences = cleanText
    .split(/(?<=[.!?])\s+/)
    .map(s => s.trim())
    .filter(s => s.length > 20 && s.length < 180);

  const pt1 = sentences[0] || `Pwofesè a te poze prensip debaz ak nosyon kle sou "${cleanTitle}".`;
  const pt2 = sentences[1] || `Li te montre kijan pou w itilize konsèp sa yo san konfizyon.`;
  const pt3 = sentences[2] || `Pou egzamen, metrize definisyon yo epi sonje kijan pou w rezoud ka yo.`;

  return `Kou sa a konsantre sou "${cleanTitle}".

Esansyèl sa pou w konprann :
• Sa kou a ye : ${pt1}
• Sa pou w metrize : ${pt2}
• Pou Egzamen : ${pt3}

Lide jeneral : Konprann lespri prensip pwofesè a te devlope yo san w pa pèdi nan detay ki twò lou.`;
}

/**
 * Traduit ou adapte un texte/HTML en vrai créole haïtien fluide et pédagogique
 */
export async function kreyolizeTextOrHtml(htmlOrText, title = '') {
  if (!htmlOrText || !String(htmlOrText).trim()) return '';
  const text = String(htmlOrText).trim();

  // Si c'est déjà en bon créole, pas besoin d'appel réseau
  if (isClearlyHaitianCreole(text) && !isClearlyFrench(text)) {
    return text;
  }

  try {
    const prompt = `Ou se ekspè pedagojik Kreyòl Ayisyen nan Pran Nòt pou etidyan inivèsitè an Ayiti.
MISYON OU :
Tradui epi adapte tèks kou sa a AN BON KREYÒL AYISYEN NATIF NATAL (òtograf ofisyèl) toutpandan w ap konsève 100% tout detay, atik lwa, non moun, egzanp konkrè ak pwen egzamen yo.
RÈG OBLIGATWA :
1. Eksplike tout ide, analiz ak egzanp yo an Kreyòl klè, vivan e fasil pou konprann.
2. Konsève tout non pwòp moun (otè, pwofesè, savan), atik lwa (ex: Article 65, 128 Code civil), dat ak fòmil syantifik.
3. Konsève baliz HTML yo (<h2>, <h3>, <p>, <ul>, <li>, <strong>, <blockquote>) pou prezantasyon an rete pwòp.

Tèks pou tradui an Kreyòl Ayisyen :
${text.slice(0, 16000)}`;

    const res = await callEdge('tutor', {
      message: prompt,
      mode: 'simple',
      scope: 'global',
      contextType: 'general',
      language: 'ht',
      saveHistory: false,
    });

    const reply = String(res?.reply || res?.text || '').trim();
    if (reply && reply.length > 40 && res?.provider !== 'local-offline-ai') {
      return reply;
    }
  } catch (err) {
    console.warn('[ai] kreyolizeTextOrHtml fallback error:', err);
  }

  return '';
}

/**
 * Génère un contenu pédagogique structuré en créole haïtien à partir du vrai texte (hors-ligne)
 */
export function createClientCreoleContent(text, title = '') {
  const cleanTitle = title || 'Kou Inivèsitè';
  const safeText = String(text || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const sentences = safeText.split(/(?<=[.!?])\s+/).filter((s) => s.length > 15);
  const intro = sentences.slice(0, 3).join(' ') || safeText.slice(0, 400);
  const dev = sentences.slice(3, 12);
  const keyPts = sentences.slice(0, 6);

  return `
    <h2>1. Entwodiksyon ak Kontèks : ${cleanTitle}</h2>
    <p>${intro || 'Pa gen kontni.'}</p>
    <h2>2. Gwo Konsèp ak Pwen Devlopman Kle</h2>
    ${dev.length ? dev.map((s) => `<p>${s}</p>`).join('') : `<p>${safeText.slice(0, 1800)}</p>`}
    <h2>3. Sa pou w sonje pou Egzamen</h2>
    <ul>
      ${keyPts.map((s, i) => `<li><strong>Pwen #${i + 1} :</strong> ${s}</li>`).join('') || '<li>Reli nòt kou a ak atansyon.</li>'}
    </ul>
  `.trim();
}

/** Génère définitions et explications (FR + HT) pour les mots soulignés/surlignés par l'étudiant. */
export async function defineHighlightedTerms({ terms = [], contextText = '', language = 'ht' } = {}) {
  const cleanTerms = Array.from(new Set((terms || []).map((t) => String(t || '').trim()).filter(Boolean)));
  if (!cleanTerms.length) return [];
  try {
    const prompt = `L'étudiant a souligné ces mots/expressions dans sa note car il veut leur définition et explication :
${cleanTerms.map((t, i) => `${i + 1}. "${t}"`).join('\n')}

Contexte de la note (extrait) :
"""
${String(contextText || '').slice(0, 1500)}
"""

Retourne STRICTEMENT un tableau JSON valide (sans texte avant ni après) :
[
  {
    "term": "mot exact",
    "definition_fr": "Définition académique claire en français",
    "explanation_fr": "Explication simple avec exemple concret en français",
    "definition_ht": "Definisyon klè an Kreyòl Ayisyen",
    "explanation_ht": "Eksplikasyon senp ak egzanp konkrè an Kreyòl Ayisyen"
  }
]`;
    const res = await askTutor({ message: prompt, language, contextType: 'note', mode: 'standard' });
    const raw = (res?.reply || '').replace(/```json\s*|\s*```/g, '').trim();
    const match = raw.match(/\[[\s\S]*\]/);
    if (match) {
      const parsed = JSON.parse(match[0]);
      if (Array.isArray(parsed) && parsed.length) return parsed;
    }
  } catch (err) {
    console.warn('[ai] defineHighlightedTerms fallback:', err);
  }
  return cleanTerms.map((term) => ({
    term,
    definition_fr: 'Terme souligné pour révision.',
    explanation_fr: 'Connectez-vous à internet et relancez l\'analyse IA pour obtenir la définition détaillée.',
    definition_ht: 'Mo sa a souliye pou revizyon.',
    explanation_ht: 'Konekte ak entènèt epi relanse analiz IA a pou w jwenn definisyon ak eksplikasyon konplè a.',
  }));
}

async function finalizeBilingualNoteFields(res, rawText, cleanHighlighted, chosenLang) {
  const stripTags = (s) => String(s || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  if (res.simple_explanation_fr) res.simple_explanation_fr = stripTags(res.simple_explanation_fr);
  if (res.simple_explanation_ht) res.simple_explanation_ht = stripTags(res.simple_explanation_ht);
  if (res.summary_ht) res.summary_ht = stripTags(res.summary_ht);

  if (res.content_html_ht && res.content_html_ht === res.content_html) {
    res.content_html_ht = '';
  }
  if (!res.summary_ht || res.summary_ht.length > 560 || res.summary_ht === res.summary) {
    const translatedSum = await kreyolizeTextOrHtml(res.summary || rawText.slice(0, 2000), res.title_ht || res.title).catch(() => '');
    res.summary_ht = translatedSum
      ? stripTags(translatedSum)
      : makeSimpleCreoleSummary(res.summary_ht || res.summary || rawText, res.title_ht || res.title);
  }
  if (!res.simple_explanation_ht || res.simple_explanation_ht === res.simple_explanation_fr) {
    const srcForExp = res.simple_explanation_fr || res.summary || rawText.slice(0, 2000);
    const translatedExp = await kreyolizeTextOrHtml(srcForExp, res.title_ht || res.title).catch(() => '');
    if (translatedExp) {
      res.simple_explanation_ht = stripTags(translatedExp);
    } else if (res.summary_ht && !res.summary_ht.startsWith('Kou sa a konsantre sou')) {
      res.simple_explanation_ht = res.summary_ht;
    }
  }
  const isDateTitle = (s) => /^\s*(cours\s+du\s+|kou\s+|n[òo]t\s+)?\d{1,4}[\/\-.\s]\d{1,2}([\/\-.\s]\d{2,4})?\s*$/i.test(String(s || ''));
  if (isDateTitle(res.title) && Array.isArray(res.keywords) && res.keywords[0]) {
    res.title = String(res.keywords[0]);
  }
  if (isDateTitle(res.title_ht) && Array.isArray(res.keywords) && res.keywords[0]) {
    res.title_ht = String(res.keywords[0]);
  }
  if (cleanHighlighted.length && (!Array.isArray(res.term_definitions) || !res.term_definitions.length)) {
    res.term_definitions = await defineHighlightedTerms({ terms: cleanHighlighted, contextText: rawText, language: chosenLang }).catch(() => []);
  }
  return res;
}

/** Nettoie d'éventuels blocs markdown ```html ... ``` autour d'une réponse HTML. */
function cleanHtmlOutput(raw) {
  let s = String(raw || '').trim();
  const fenced = s.match(/```(?:html)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) s = fenced[1].trim();
  s = s.replace(/^```(?:html)?\s*/i, '').replace(/```\s*$/i, '').trim();
  return s;
}

function extractStudyPoints(htmlOrText, rawFallback = '') {
  const html = String(htmlOrText || '');
  const cleanBlock = (m) => m[1].replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/gi, ' ').replace(/\s+/g, ' ').trim();
  const listBlocks = [...html.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)].map(cleanBlock).filter((s) => s.length >= 24);
  const proseBlocks = [...html.matchAll(/<(?:p|blockquote)\b[^>]*>([\s\S]*?)<\/(?:p|blockquote)>/gi)]
    .map(cleanBlock)
    .filter((s) => s.length >= 24);
  const plain = (html.replace(/<[^>]+>/g, ' ') || String(rawFallback || ''))
    .replace(/&nbsp;|&#160;/gi, ' ').replace(/\s+/g, ' ').trim();
  const candidates = listBlocks.length ? listBlocks : (proseBlocks.length ? proseBlocks : plain.split(/(?<=[.!?;])\s+/).map((s) => s.trim()));
  const unique = [];
  const seen = new Set();
  for (const item of candidates) {
    const point = item.replace(/^[-*•\d.)\s]+/, '').trim();
    const key = point.toLowerCase();
    if (point.length < 24 || seen.has(key)) continue;
    seen.add(key);
    unique.push(point.slice(0, 320));
    if (unique.length >= 6) break;
  }
  if (!unique.length && plain) unique.push(plain.slice(0, 320));
  return unique;
}

function hasEmptyStudySections(html) {
  const source = String(html || '');
  const headings = [...source.matchAll(/<h([23])\b[^>]*>([\s\S]*?)<\/h\1>/gi)];
  return headings.some((heading, index) => {
    const section = source.slice((heading.index || 0) + heading[0].length, headings[index + 1]?.index ?? source.length);
    if (heading[1] === '2' && /<h3\b/i.test(section)) return false;
    const text = section.replace(/<br\s*\/?\s*>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/gi, ' ').replace(/\s+/g, ' ').trim();
    return text.length < 32;
  });
}

function removeEmptyStudyHeadings(html) {
  let result = String(html || '');
  const headings = [...result.matchAll(/<h([23])\b[^>]*>[\s\S]*?<\/h\1>/gi)];
  for (let index = headings.length - 1; index >= 0; index -= 1) {
    const heading = headings[index];
    const start = (heading.index || 0) + heading[0].length;
    const end = headings[index + 1]?.index ?? result.length;
    const section = result.slice(start, end);
    if (heading[1] === '2' && /<h3\b/i.test(section)) continue;
    const bodyText = section.replace(/<br\s*\/?\s*>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/gi, ' ').replace(/\s+/g, ' ').trim();
    if (bodyText.length < 32) result = `${result.slice(0, heading.index || 0)}${result.slice(start)}`;
  }
  return result;
}

function sampleForMetadata(text, maxChars = 6500) {
  const source = String(text || '').trim();
  if (source.length <= maxChars) return source;
  const count = 6;
  const size = Math.floor(maxChars / count);
  const lastStart = Math.max(0, source.length - size);
  return Array.from({ length: count }, (_, i) => {
    const start = Math.floor(lastStart * i / (count - 1));
    return source.slice(start, start + size);
  }).join('\n\n');
}

/** Structuration complète d'une note brute + suggestion de cours. */
export async function processNote({ rawText, highlightedTerms = [], language, faculty, level, courses = [], noteId, mode = 'standard' } = {}) {
  // Les notes structurées principales doivent toujours être rédigées exclusivement en Français académique.
  const chosenLang = 'fr';
  const cleanHighlighted = Array.isArray(highlightedTerms) ? highlightedTerms.filter(Boolean) : [];
  const safeRaw = String(rawText || '').trim();
  const minHtmlChars = Math.min(1800, Math.max(180, Math.ceil(safeRaw.length * 0.18)));
  let partialEdge = null;
  let lastError = null;

  try {
    const res = await callEdge('process-note', {
      rawText: safeRaw,
      highlightedTerms: cleanHighlighted,
      language: chosenLang,
      faculty,
      level,
      courses,
      noteId,
      mode,
    });
    const candidate = Array.isArray(res)
      ? res[0]
      : (res?.['0'] && typeof res['0'] === 'object'
        ? { ...res, ...res['0'] }
        : (res?.result && typeof res.result === 'object' ? { ...res, ...res.result } : res));
    if (candidate && !candidate.content_html) {
      candidate.content_html = candidate.html || candidate.body || candidate.structured_html || candidate.content || '';
    }
    const htmlPlainLen = candidate?.content_html
      ? String(candidate.content_html).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().length
      : 0;
    const bodyPlainLen = candidate?.content_html
      ? [...String(candidate.content_html).matchAll(/<(?:p|li|blockquote)\b[^>]*>([\s\S]*?)<\/(?:p|li|blockquote)>/gi)]
        .map((m) => m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim())
        .filter((s) => s.length >= 20)
        .join(' ').length
      : 0;
    const hasRichContentHtml = htmlPlainLen >= minHtmlChars
      && bodyPlainLen >= Math.min(900, Math.max(120, Math.floor(safeRaw.length * 0.18)))
      && !hasEmptyStudySections(candidate.content_html)
      && !isClearlyHaitianCreole(candidate.content_html);
    const hasExamQa = Array.isArray(candidate?.exam_qa) && candidate.exam_qa.length >= 2;
    const hasSimpleFr = Boolean(candidate?.simple_explanation_fr && String(candidate.simple_explanation_fr).trim().length >= 30);

    if (candidate && hasRichContentHtml && hasExamQa && hasSimpleFr) {
      return await finalizeBilingualNoteFields(candidate, safeRaw, cleanHighlighted, chosenLang);
    }
    if (candidate && typeof candidate === 'object') {
      partialEdge = candidate;
      if (!hasRichContentHtml) partialEdge.content_html = '';
    }
  } catch (err) {
    lastError = err;
    console.warn('[ai] process-note edge function failed, activating split academic fallback via tutor:', err);
    if (err?.code === 'not_authenticated' || err?.code === 'quota_exceeded') {
      throw err;
    }
  }

  // The legacy client fallback accepts one short prompt only. Never feed it a
  // truncated prefix of a long lecture: keep the entire source in the local
  // draft instead, and let the UI report that server AI was unavailable.
  if (safeRaw.length > 30000 && !partialEdge?.content_html) {
    return {
      ...createClientFallbackStructuredNote({ rawText: safeRaw, faculty, level, courses }),
      isOfflineFallback: true,
      fallbackReason: lastError?.userMessage || lastError?.message || '',
    };
  }

  // Repli robuste en 2 appels parallèles ciblés via tutor (HTML Français exhaustif + Métadonnées JSON compactes)
  try {
    const courseListHint = courses.length ? `Cours existants : ${JSON.stringify(courses.map(c => ({ id: c.id, name: c.name })))}` : '';

    const needsHtml = !partialEdge?.content_html;
    const needsMeta = !(
      partialEdge?.title &&
      partialEdge?.summary &&
      partialEdge?.summary_ht &&
      partialEdge?.simple_explanation_fr &&
      Array.isArray(partialEdge?.exam_qa) && partialEdge.exam_qa.length >= 2 &&
      Array.isArray(partialEdge?.takeaways) && partialEdge.takeaways.filter((x) => String(x || '').trim().length >= 12).length >= 3 &&
      Array.isArray(partialEdge?.keywords) && partialEdge.keywords.length >= 3 &&
      Array.isArray(partialEdge?.questions_for_professor) && partialEdge.questions_for_professor.length >= 2 &&
      (!cleanHighlighted.length || (Array.isArray(partialEdge?.term_definitions) && partialEdge.term_definitions.length >= cleanHighlighted.length))
    );

    const htmlPrompt = `Tu es le professeur agrégé et rédacteur académique d'élite de Pran Nòt en Haïti.
MISSION CRUCIALE : Transforme cette retranscription brute d'amphithéâtre en une FICHE DE COURS UNIVERSITAIRE COMPLÈTE, RIGOUREUSE ET DENSE, rédigée EXCLUSIVEMENT EN FRANÇAIS ACADÉMIQUE.

RÈGLES ABSOLUES DE FIDÉLITÉ, DE DENSITÉ ET DE COMPLÉTUDE :
1. Conserve toutes les notions réelles. Donne une explication complète par point, mais reste concis : ne répète pas les idées et ne gonfle pas le texte.
2. RESPECT RIGOUREUX DU SENS DU PROFESSEUR : Ne modifie JAMAIS le sens juridique ou logique enseigné. Conserve fidèlement les distinctions, délais et règles exactes.
3. Intègre en français toutes les explications en créole et élimine seulement le bruit réel.
4. Garde les références et chiffres de la source. N'ajoute aucun exemple, chiffre ou notion absent du texte brut.
5. STRUCTURE HTML OBLIGATOIRE (renvoie UNIQUEMENT du HTML propre avec <h2>, <h3>, <p>, <ul>, <li>, <strong>, <blockquote> — sans aucun texte avant ou après, sans balises vides et sans titre ni puce sans explication) :
<h2>1. Introduction et Contexte du Cours</h2>
<h2>2. Développement Principal et Concepts Clés</h2>
(Utilise des <h3> uniquement pour les thèmes présents dans la source. Remplis chaque puce avec une notion et son explication.)
<h2>3. Textes Légaux, Auteurs et Références Citées</h2>
<h2>4. Applications Pratiques et Exemples Concrets</h2>
<h2>5. Points Essentiels à Retenir pour l'Examen</h2>
(Chaque point essentiel doit reprendre une idée réellement expliquée dans le cours.)

Texte brut du cours :
${safeRaw.slice(0, 30000)}`;

    const buildMetaPrompt = (sourceText) => `Tu es l'analyste académique de Pran Nòt. Analyse ce cours et retourne STRICTEMENT un objet JSON valide (sans texte avant ni après) :
${courseListHint}
{
  "title": "Titre académique précis du cours en Français (JAMAIS une date)",
  "title_ht": "Tit akademik klè kou a an Kreyòl",
  "summary": "Résumé académique rigoureux en 2 paragraphes complets en Français",
  "summary_ht": "Rezime kout, klè e natirèl an 4 a 6 fraz Kreyòl Ayisyen natif natal (SANS balises HTML)",
  "simple_explanation_fr": "Explication simple, fluide et pédagogique étape par étape en Français (SANS balises HTML)",
  "simple_explanation_ht": "Eksplikasyon senp, vivan, etap pa etap an Kreyòl Ayisyen natif natal (SAN baliz HTML)",
  "exam_qa": [
    {
      "question": "Question d'examen précise et réaliste",
      "answer": "Réponse modèle complète avec articles/références",
      "explanation": "Critères de notation et pièges à éviter"
    }
  ],
  "questions_for_professor": [
    {
      "question": "Question pertinente à poser au professeur",
      "purpose": "Ce que cette question clarifie",
      "hint": "Point clé à écouter"
    }
  ],
  "takeaways": ["Point clé d'examen 1", "Point clé 2", "Point clé 3", "Point clé 4", "Point clé 5"],
  "keywords": ["Mot-clé 1", "Mot-clé 2", "Mot-clé 3", "Mot-clé 4", "Mot-clé 5"],
  "homework": [],
  "term_definitions": [],
  "suggested_course_id": null
}
Fournis 4 items dans "exam_qa" et 3 items dans "questions_for_professor".
${cleanHighlighted.length ? `Mots soulignés à définir dans "term_definitions" : ${cleanHighlighted.join(', ')}` : ''}

Texte du cours :
${sourceText}`;

    const waitMs = (ms) => new Promise((r) => setTimeout(r, ms));
    const callTutorWithRetry = async (payload, delayBeforeMs = 0) => {
      if (delayBeforeMs > 0) await waitMs(delayBeforeMs);
      try {
        return await callEdge('tutor', payload);
      } catch (err) {
        lastError = err;
        if (err?.code === 'not_authenticated' || err?.code === 'quota_exceeded') throw err;
        await waitMs(4500);
        try {
          return await callEdge('tutor', payload);
        } catch (err2) {
          lastError = err2;
          return null;
        }
      }
    };

    let htmlRes = null;
    if (needsHtml) {
      // Espacer après process-note pour respecter la limite RPM d'OpenRouter
      htmlRes = await callTutorWithRetry({
        message: htmlPrompt,
        mode: 'standard',
        scope: 'global',
        contextType: 'general',
        faculty: faculty || 'autre',
        level: level || 'L1',
        language: 'fr',
        saveHistory: false,
      }, partialEdge ? 3500 : 0);
    }

    let cleanedHtml = htmlRes?.reply ? cleanHtmlOutput(htmlRes.reply) : '';

    // A resposta pode parecer longa por causa de títulos, mas continuar sem conteúdo
    // nos subtítulos. Peça uma nova versão baseada na fonte antes de cair no modo de
    // preservação literal do texto.
    if (needsHtml && cleanedHtml.length >= 100 && hasEmptyStudySections(cleanedHtml)) {
      const repairRes = await callTutorWithRetry({
        message: `La fiche précédente contient des titres de section sans explication. Reprends intégralement la source ci-dessous et rends une fiche de cours réellement structurée. Chaque titre doit être suivi d'un paragraphe ou d'une liste contenant des faits expliqués tirés de la source. Supprime tout titre qui ne peut pas être rempli. Ne transforme pas une formulation juridique ambiguë en règle certaine, ne complète rien de mémoire, et conserve les réserves. N'inclus aucune section vide et ne répète pas la transcription entière. Réponds uniquement en HTML propre (<h2>, <h3>, <p>, <ul>, <li>, <strong>, <blockquote>).\n\nSOURCE :\n${safeRaw.slice(0, 30000)}`,
        mode: 'standard',
        scope: 'global',
        contextType: 'general',
        faculty: faculty || 'autre',
        level: level || 'L1',
        language: 'fr',
        saveHistory: false,
      }, 2500);
      const repairedHtml = repairRes?.reply ? cleanHtmlOutput(repairRes.reply) : '';
      if (repairedHtml.length >= 100 && !hasEmptyStudySections(repairedHtml)) {
        cleanedHtml = repairedHtml;
        htmlRes = repairRes;
      }
    }
    // Defans final: si modèl la kite yon sous-tit vid, retire l anvan n mete
    // rezilta a nan editè a; tit vid pa dwe pase kòm yon pati nan fich la.
    cleanedHtml = removeEmptyStudyHeadings(cleanedHtml);

    // Repli supplémentaire via ai-gateway (correct_text) si tutor a échoué ou tronqué le HTML
    if (needsHtml && cleanedHtml.replace(/<[^>]+>/g, ' ').trim().length < 400) {
      await waitMs(3500);
      const gwHtmlRes = await aiGateway({
        task: 'correct_text',
        faculty: faculty || 'autre',
        level: level || 'L1',
        language: 'fr',
        payload: { rawText: safeRaw },
      }).catch((e) => { lastError = e; return null; });
      const gwText = String(gwHtmlRes?.result?.text || gwHtmlRes?.text || '').trim();
      if (gwText.length >= 250) {
        const paras = gwText.split(/\n\s*\n/).map(p => p.trim()).filter(Boolean);
        cleanedHtml = `<h2>1. Notes de Cours Structurées</h2>${paras.map(p => `<p>${p.replace(/\n/g, '<br>')}</p>`).join('')}`;
        if (!htmlRes) htmlRes = { provider: gwHtmlRes?.provider || 'ai-gateway' };
      }
    }

    let metaRes = null;
    if (needsMeta) {
    const metaSrc = sampleForMetadata(cleanedHtml.length >= 800
      ? cleanedHtml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
      : safeRaw);
      metaRes = await callTutorWithRetry({
        message: buildMetaPrompt(metaSrc),
        mode: 'simple',
        scope: 'global',
        contextType: 'general',
        faculty: faculty || 'autre',
        level: level || 'L1',
        language: 'fr',
        saveHistory: false,
      }, needsHtml ? 3000 : 0);
    }
    const rawParsedMeta = metaRes?.reply ? cleanAndParseJsonClient(metaRes.reply) : null;
    const parsedMeta = Array.isArray(rawParsedMeta) ? rawParsedMeta[0] : rawParsedMeta;

    const sourceFallback = createClientFallbackStructuredNote({ rawText: safeRaw, faculty, level, courses });
    const finalContentHtml = cleanedHtml.length >= 100 && !hasEmptyStudySections(cleanedHtml)
      ? cleanedHtml
      : (partialEdge?.content_html && !hasEmptyStudySections(partialEdge.content_html)
        ? partialEdge.content_html
        : sourceFallback.content_html);
    const usedSourceFallback = finalContentHtml === sourceFallback.content_html;

    if (finalContentHtml || parsedMeta?.summary || parsedMeta?.title || partialEdge?.summary || partialEdge?.title) {
      const merged = {
        ...(partialEdge || {}),
        ...(parsedMeta || {}),
        content_html: finalContentHtml || `<h2>${parsedMeta?.title || partialEdge?.title || 'Notes de Cours'}</h2><p>${parsedMeta?.summary || partialEdge?.summary || safeRaw.slice(0, 1500)}</p>`,
        title: parsedMeta?.title || partialEdge?.title || 'Notes de Cours Universitaires',
        title_ht: parsedMeta?.title_ht || partialEdge?.title_ht || '',
        summary: parsedMeta?.summary || partialEdge?.summary || '',
        summary_ht: parsedMeta?.summary_ht || partialEdge?.summary_ht || '',
        simple_explanation_fr: parsedMeta?.simple_explanation_fr || partialEdge?.simple_explanation_fr || '',
        simple_explanation_ht: parsedMeta?.simple_explanation_ht || partialEdge?.simple_explanation_ht || '',
        implied_points: (Array.isArray(partialEdge?.implied_points) && partialEdge.implied_points.length)
          ? partialEdge.implied_points
          : (parsedMeta?.implied_points || []),
      };
      const evidencePoints = extractStudyPoints(finalContentHtml, safeRaw);
      const modelPoints = Array.isArray(merged.takeaways)
        ? merged.takeaways.map((x) => String(x || '').trim()).filter((x) => x.length >= 12)
        : [];
      merged.takeaways = Array.from(new Set([...modelPoints, ...evidencePoints])).slice(0, 6);
      if (!merged.summary) merged.summary = evidencePoints.slice(0, 3).join('\n\n') || safeRaw.slice(0, 700);
      if (!Array.isArray(merged.keywords) || !merged.keywords.length) {
        merged.keywords = Array.from(new Set(evidencePoints.flatMap((p) => p.match(/\b[\p{L}][\p{L}-]{5,}\b/gu) || []))).slice(0, 6);
      }
      if (!merged.content_text && merged.content_html) {
        merged.content_text = merged.content_html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      }
      await finalizeBilingualNoteFields(merged, safeRaw, cleanHighlighted, chosenLang);
      if (!merged.simple_explanation_fr) {
        merged.simple_explanation_fr = merged.summary || 'Explication synthétique et détaillée du cours pour révision.';
      }
      if (!merged.simple_explanation_ht) {
        merged.simple_explanation_ht = makeSimpleCreoleSummary(merged.summary_ht || merged.summary || safeRaw, merged.title_ht || merged.title);
      }
      if (!Array.isArray(merged.exam_qa) || !merged.exam_qa.length) {
        const titleRef = merged.title || 'Cours';
        merged.exam_qa = [
          {
            question: `Quels sont les concepts fondamentaux et principes majeurs exposés dans la leçon sur "${titleRef}" ?`,
            answer: `La leçon articule les points cardinaux suivants : ${(merged.takeaways || []).slice(0, 3).join(' ; ') || merged.summary || 'définitions clés et méthode d\'analyse'}.`,
            explanation: `À l'évaluation, le professeur vérifie la rigueur terminologique et la précision des exemples cités.`
          },
          {
            question: `Quelles sont les erreurs ou pièges fréquents à éviter lors de l'application de ces notions à l'examen ?`,
            answer: `Il faut distinguer rigoureusement les principes généraux des exceptions pratiques et éviter toute confusion conceptuelle.`,
            explanation: `La précision des distinctions théoriques rapporte le maximum de points selon le barème.`
          }
        ];
      }
      return {
        ok: true,
        ...merged,
        isPartialFallback: !finalContentHtml || usedSourceFallback,
        provider: htmlRes?.provider || metaRes?.provider || partialEdge?.provider || 'gemini-fallback',
      };
    }
    lastError = new Error(
      `empty_split_response(edge=${partialEdge ? Object.keys(partialEdge).join(',') : 'none'}; htmlLen=${cleanedHtml.length}; htmlReply=${String(htmlRes?.reply || '').slice(0, 80)}; metaReply=${String(metaRes?.reply || '').slice(0, 80)})`
    );
  } catch (fallbackErr) {
    lastError = fallbackErr;
    console.warn('[ai] tutor edge note processing fallback failed:', fallbackErr);
  }

  // Dernier recours : structuration locale bilingue (signalée comme repli hors-ligne)
  const localNote = createClientFallbackStructuredNote({
    rawText: safeRaw,
    faculty,
    level,
    courses,
  });
  return {
    ...localNote,
    isOfflineFallback: true,
    fallbackReason: lastError?.userMessage || lastError?.message || '',
  };
}

/**
 * Repli local intelligent hors-ligne pour structurer une note de cours universitaire
 * en version bilingue complète (Français académique + Kreyòl Ayisyen) avec explications simples et Q&A d'examen.
 */
export function createClientFallbackStructuredNote({ rawText = '', faculty = '', level = 'L1', courses = [] } = {}) {
  const safeText = String(rawText || '').trim();
  const lines = safeText.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const firstLine = lines[0] || 'Notes de Cours';
  const cleanTitle = firstLine.replace(/^[#\-*0-9.\s]+/, '').slice(0, 70).trim() || 'Notes de Cours Universitaires';

  const paragraphs = safeText
    .split(/\n\s*\n/)
    .map(p => p.trim())
    .filter(Boolean);
  const studyPoints = safeText
    .split(/\r?\n+|(?<=[.!?;])\s+/)
    .map((p) => p.trim())
    .filter((p) => p.length >= 24);

  const words = safeText.split(/\s+/).filter(w => w.length > 4);
  const freq = {};
  for (const w of words) {
    const clean = w.toLowerCase().replace(/[^a-zà-öø-ÿ]/gi, '');
    if (clean.length > 4 && !['cette', 'notre', 'votre', 'leurs', 'aussi', 'comme', 'faire', 'avoir', 'etudiant', 'professeur', 'menm', 'konsa', 'paske', 'pouki'].includes(clean)) {
      freq[clean] = (freq[clean] || 0) + 1;
    }
  }
  const topKeywords = Object.entries(freq)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([w]) => w.charAt(0).toUpperCase() + w.slice(1));

  const bodyParagraphs = paragraphs.length ? paragraphs : [safeText];
  const contentHtmlFr = `
    <h2>Notes de cours structurées</h2>
    ${bodyParagraphs.map((p) => `<p>${p}</p>`).join('')}
    ${studyPoints.length ? `<h2>Points clés tirés du texte</h2><ul>${studyPoints.slice(0, 6).map((p) => `<li>${p}</li>`).join('')}</ul>` : ''}
  `.trim();

  const contentHtmlHt = createClientCreoleContent(safeText, cleanTitle);

  const simpleExplanationFr = `
Ce cours aborde principalement la thématique "${cleanTitle}". En résumé simple : le professeur pose les principes fondamentaux à travers des concepts et cas pratiques concrets. Pour réussir vos examens, retenez bien les définitions clés et la méthode d'analyse développée durant la séance.
  `.trim();

  const simpleExplanationHt = `
Kou sa a te konsantre sou sijè "${cleanTitle}" la. An kreyòl senp : pwofesè a eksplike prensip esansyèl yo pou w ka konprann kijan pou w analize sijè a san konfizyon. Pou egzamen, asire w ou konprann tout definisyon yo ak fason pou aplike yo nan ka pratik.
  `.trim();

  const examQa = [
    {
      question: `Définissez et contextualisez la notion centrale de "${cleanTitle}" d'après les enseignements du cours.`,
      answer: `La notion de "${cleanTitle}" s'articule autour des principes fondamentaux développés durant la séance : ${paragraphs[0]?.slice(0, 160) || 'définition rigoureuse et application méthodique'}.`,
      explanation: `À l'examen, le professeur évalue la précision terminologique et la capacité à citer les applications concrètes.`
    },
    {
      question: `Quels sont les pièges méthodologiques majeurs à éviter concernant les notions abordées dans ce cours ?`,
      answer: `Il convient d'éviter les généralisations hâtives et de distinguer clairement la règle de principe de ses exceptions pratiques.`,
      explanation: `Les correcteurs sanctionnent les amalgames conceptuels et privilégient la rigueur de la démonstration.`
    },
    {
      question: `Comment articuler ces concepts avec un cas pratique ou un sujet de dissertation à l'évaluation ?`,
      answer: `Il faut poser d'abord les définitions et le cadre théorique, puis confronter les faits aux règles scientifiques ou juridiques avec un raisonnement structuré.`,
      explanation: `Cette démarche garantit une note maximale selon le barème universitaire en Haïti.`
    }
  ];

  const profQuestions = [
    {
      question: `Professeur, quel est le piège ou l'erreur la plus fréquente commise par les étudiants à l'examen sur "${cleanTitle}" ?`,
      purpose: `Permet d'anticiper les critères stricts d'évaluation du professeur.`,
      hint: `Écouter les nuances, exceptions et subtilités méthodologiques.`
    },
    {
      question: `Comment ces principes s'articulent-ils concrètement avec la pratique et le contexte en Haïti aujourd'hui ?`,
      purpose: `Démontre une capacité d'analyse critique et contextualisée.`,
      hint: `Noter les références juridiques, médicales ou institutionnelles locales.`
    },
    {
      question: `En cas de situation contradictoire ou de cas limite sur ce thème, quelle démarche d'analyse préconisez-vous ?`,
      purpose: `Clarifier la méthodologie de résolution attendue lors des épreuves.`,
      hint: `Mémoriser l'ordre des étapes d'argumentation recommandées.`
    }
  ];

  const detailedSummaryFr = paragraphs.length > 1
    ? paragraphs.slice(0, 3).join('\n\n')
    : `Ce cours porte sur l'étude approfondie de "${cleanTitle}".\n\nLe professeur développe les définitions essentielles, les mécanismes fondamentaux et la portée pratique des notions présentées dans ce chapitre.\n\nPour la préparation des évaluations, il est capital de maîtriser les concepts clés, les distinctions méthodologiques et les applications concrètes exposées lors de cette séance :\n${safeText.slice(0, 450)}`;

  const simpleSummaryHt = makeSimpleCreoleSummary(safeText, cleanTitle);

  return {
    ok: true,
    title: cleanTitle,
    title_ht: cleanTitle,
    summary: detailedSummaryFr,
    summary_ht: simpleSummaryHt,
    content_html: contentHtmlFr,
    content_html_ht: contentHtmlHt,
    content_text: safeText,
    simple_explanation_fr: simpleExplanationFr,
    simple_explanation_ht: simpleExplanationHt,
    exam_qa: examQa,
    questions_for_professor: profQuestions,
    takeaways: studyPoints.slice(0, 6).map(p => p.slice(0, 320)),
    keywords: topKeywords.length ? topKeywords : ['Cours', 'Révision', 'Examen'],
    homework: [],
    suggested_course_id: null,
    provider: 'local-offline-ai',
  };
}

/**
 * Analyse le texte brut d'une prise de notes / transcription et corrige automatiquement
 * la cohérence, la syntaxe, le sens des phrases coupées ou mal comprises par l'audio.
 */
export async function correctRawTextSense({ rawText, language = 'fr', faculty, level } = {}) {
  const safeText = String(rawText || '').trim();
  if (!safeText) return { ok: false, message: 'Texte vide' };

  const isHt = language === 'ht';
  const targetLang = isHt ? 'ht' : 'fr';
  let lastErr = null;

  // 1. Route dédiée via ai-gateway (task: correct_text)
  try {
    const gwRes = await aiGateway({
      task: 'correct_text',
      faculty: faculty || 'general',
      level: level || 'L1',
      language: targetLang,
      payload: { rawText: safeText.slice(0, 20000) },
    });
    const corrected = String(gwRes?.result?.text || gwRes?.text || '').trim();
    if (corrected && gwRes?.provider !== 'local-offline-ai') {
      return { ok: true, correctedText: corrected, provider: gwRes?.provider || 'ai-gateway' };
    }
  } catch (err) {
    lastErr = err;
    console.warn('[ai] correctRawTextSense ai-gateway failed, trying tutor edge:', err);
    if (err?.code === 'not_authenticated' || err?.code === 'quota_exceeded') {
      throw err;
    }
  }

  // 2. Repli direct sur la Edge Function tutor (sans jamais passer par offlineSmartTutor)
  try {
    const prompt = `Tu es le correcteur et clarificateur académique en temps réel de Pran Nòt en Haïti.
Le texte brut ci-dessous provient de frappes rapides ou d'une transcription audio en amphithéâtre (créole haïtien et/ou français). Il peut comporter des mots coupés, des contresens phonétiques, des phrases incomplètes ou des transitions manquantes.

TA MISSION :
1. Analyse minutieusement l'INTÉGRALITÉ du texte brut ci-dessous.
2. Rétablis la fluidité, la cohérence et le sens logique de chaque phrase.
3. Corrige les fautes de frappe et les transcriptions phonétiques erronées (restitue les termes techniques exacts en droit, philosophie, médecine, sciences, économie ou ingénierie).
4. Préserve scrupuleusement 100% des faits, noms de personnes, dates, lois et concepts mentionnés par le professeur.
5. Reste au plus près des paroles originales sans faire de résumé abstrait : c'est le texte brut de l'étudiant clarifié, rendu parfaitement fluide, lisible et logique.
6. Rédige le résultat en ${isHt ? 'Kreyòl Ayisyen klè' : 'Français soigné et clair'}.
7. Renvoie UNIQUEMENT le texte corrigé, sans introduction.

Texte brut :
${safeText.slice(0, 16000)}`;

    const res = await callEdge('tutor', {
      message: prompt,
      mode: 'simple',
      scope: 'global',
      contextType: 'general',
      faculty: faculty || 'general',
      level: level || 'L1',
      language: targetLang,
      saveHistory: false,
    });

    const corrected = String(res?.reply || res?.text || '').trim();
    if (corrected && res?.provider !== 'local-offline-ai') {
      return { ok: true, correctedText: corrected, provider: res?.provider || 'ai' };
    }
  } catch (err) {
    lastErr = err;
    console.warn('[ai] correctRawTextSense tutor edge failed:', err);
  }

  return {
    ok: false,
    message: lastErr?.userMessage || lastErr?.message || (isHt
      ? 'Sèvè IA a pa disponib pou kounye a. Tcheke koneksyon w epi eseye ankò.'
      : 'Le serveur IA est temporairement inaccessible. Vérifiez votre connexion et réessayez.'),
  };
}

/**
 * Génère des questions intelligentes, ciblées et respectueuses à poser au professeur
 * basées sur le cours et les potentielles zones d'ombre ou approfondissements d'examen.
 */
export async function generateProfessorQuestions({ content, title, faculty, level, language = 'fr' } = {}) {
  const safeTitle = String(title || 'Kou a').trim();
  const safeContent = String(content || '').trim() || safeTitle;
  const isHt = language === 'ht';

  try {
    const prompt = `Tu es le conseiller méthodologique universitaire de Pran Nòt en Haïti.
À partir du cours ci-dessous (titre : "${safeTitle.replace(/"/g, "'")}"), identifie 3 à 5 questions particulièrement intelligentes, pertinentes et respectueuses qu'un étudiant peut poser à son professeur à la fin du cours ou pendant la séance.

Chaque question doit :
1. Éclaircir une ambiguïté réelle ou un cas limite (piège d'examen).
2. Illustrer une application concrète (ex: contexte juridique, médical, économique ou technique en Haïti).
3. Montrer que l'étudiant a bien suivi et pousse la réflexion plus loin.

Retourne STRICTEMENT et UNIQUEMENT ce JSON valide :
{
  "questions": [
    {
      "question": "Énoncé exact de la question prêt à être lu au professeur",
      "purpose": "Pourquoi poser cette question (ce que cela clarifie pour l'examen)",
      "hint": "Ce qu'il faut écouter attentivement dans la réponse du professeur"
    }
  ]
}

Cours :
${safeContent.slice(0, 15000)}`;

    const res = await askTutor({
      message: prompt,
      mode: 'simple',
      scope: 'global',
      faculty,
      level,
      language: isHt ? 'ht' : 'fr',
    });

    const parsed = cleanAndParseJsonClient(res?.reply || res?.text || '');
    if (Array.isArray(parsed?.questions) && parsed.questions.length > 0) {
      return { ok: true, questions: parsed.questions, provider: res?.provider || 'ai' };
    }
  } catch (err) {
    console.warn('[ai] generateProfessorQuestions failed:', err);
  }

  // Repli local intelligent
  return {
    ok: true,
    questions: [
      {
        question: isHt
          ? `Pwofesè, ki pi gwo pyèj oswa konfizyon etidyan yo konn fè nan egzamen sou konsèp "${safeTitle}" la ?`
          : `Professeur, quel est le piège ou l'erreur la plus fréquente commise par les étudiants à l'examen sur le thème "${safeTitle}" ?`,
        purpose: isHt ? 'Pèmèt ou konnen egzakteman sou kisa pwofesè a pral egzije plis rigè.' : 'Permet d\'anticiper les critères d\'évaluation stricts de l\'enseignant.',
        hint: isHt ? 'Koute atantivman nuans ak eksepsyon li site yo.' : 'Écouter les nuances, exceptions et subtilités méthodologiques.',
      },
      {
        question: isHt
          ? `Èske nou ka aplike prensip sa a dirèkteman nan reyalite ak kontèks peyi Dayiti jodi a ?`
          : `Comment ce principe s'articule-t-il concrètement avec la réalité et la pratique en Haïti aujourd'hui ?`,
        purpose: isHt ? 'Montre ou konprann enpak pratik kou a sou teren an.' : 'Démontre une capacité d\'analyse critique et contextualisée.',
        hint: isHt ? 'Gade si gen lwa, dekrè oswa egzanp lokal li site.' : 'Noter les références juridiques, médicales ou institutionnelles locales.',
      },
      {
        question: isHt
          ? `Si yon ka pratik prezante yon eksepsyon sou pwen sa a, ki metòd nou dwe itilize pou rezoud li ?`
          : `En cas de situation contradictoire ou de cas limite sur cette notion, quelle démarche d'analyse préconisez-vous ?`,
        purpose: isHt ? 'Mete aksan sou metodoloji rezolisyon ka pratik pou egzamen.' : 'Clarifier la méthodologie de résolution attendue lors des épreuves.',
        hint: isHt ? 'Koute lòd etap ak agiman pwofesè a bay yo.' : 'Mémoriser l\'ordre des étapes d\'argumentation recommandées.',
      },
    ],
    provider: 'local-resilient',
  };
}

/** Analyse d'un syllabus (texte ou image). */
export async function processSyllabus({ text, imageBase64, language, faculty, level, courseId, syllabusId } = {}) {
  try {
    return await callEdge('process-syllabus', {
      text,
      imageBase64,
      language: language || getLang(),
      faculty,
      level,
      courseId,
      syllabusId,
    });
  } catch (err) {
    console.warn('[ai] process-syllabus edge function failed, falling back to askTutor:', err);
    try {
      const fallbackPrompt = `Analyse ce syllabus universitaire et découpe-le en chapitres / unités d'apprentissage claires.
Retourne UNIQUEMENT un JSON valide au format exact suivant, sans aucun bloc markdown, sans texte additionnel :
{
  "course_title": "Titre du cours",
  "professor": "Nom de l'enseignant",
  "objectives": ["Objectif 1", "Objectif 2"],
  "evaluation": "Pondération des examens",
  "study_order": ["Chapitre 1", "Chapitre 2"],
  "units": [
    {
      "title": "Titre du chapitre",
      "description": "Description concise",
      "objectives": ["Obj 1"],
      "keywords": ["mot-clé 1"],
      "planned_week": 1,
      "weight": 15
    }
  ]
}

Texte du syllabus :
${(text || '').slice(0, 25000)}`;

      const tutorRes = await askTutor({
        message: fallbackPrompt,
        mode: 'simple',
        scope: 'global',
        contextType: 'general',
        faculty,
        level,
        language: language || getLang(),
      });

      const reply = tutorRes?.reply || '';
      const parsed = cleanAndParseJsonClient(reply);
      if (Array.isArray(parsed?.units) && parsed.units.length) {
        return { analysis: parsed, provider: tutorRes?.provider || 'gemini-fallback' };
      }
    } catch (fallbackErr) {
      console.warn('[ai] askTutor syllabus fallback failed:', fallbackErr);
    }
    throw err;
  }
}

/** Repli local intelligent pour créer des flashcards sans IA */
function createClientFallbackCards({ content = '', title = 'Kat memwa', count = 8, language = 'ht' } = {}) {
  const isHt = language === 'ht';
  const clean = String(content || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const sentences = clean
    .split(/[.!?\n]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 15 && s.length < 220);

  const cards = [];

  cards.push({
    type: 'definition',
    front: isHt ? `Ki lide oswa sijè prensipal "${title}" abòde ?` : `Quel est le thème principal abordé dans "${title}" ?`,
    back: isHt
      ? (sentences[0] || `Konsèp fondamantal etidye nan kad "${title}".`)
      : (sentences[0] || `Notion fondamentale abordée dans le cadre de "${title}".`),
    tags: [title.slice(0, 30)],
  });

  for (let i = 1; i < Math.min(sentences.length, count); i++) {
    const s = sentences[i];
    cards.push({
      type: 'qa',
      front: isHt ? `Kisa pou w sonje sou pwen sa a : "${s.slice(0, 100)}..." ?` : `Que retenir de ce point clé : "${s.slice(0, 100)}..." ?`,
      back: s,
      tags: ['etid'],
    });
  }

  if (cards.length < count) {
    cards.push({
      type: 'qa',
      front: isHt ? `Ki pi bon estrateji pou metrize nòt sa a ?` : `Quelle est la méthode recommandée pour assimiler ce cours ?`,
      back: isHt
        ? 'Pratike repitisyon espase chak jou ak tès regilye sou Pran Nòt.'
        : 'Pratiquer la répétition espacée quotidienne et des quiz réguliers sur Pran Nòt.',
      tags: ['metodoloji'],
    });
  }

  return {
    ok: true,
    cards: cards.slice(0, count),
    provider: 'local-resilient',
  };
}

/** Repli local intelligent pour créer un quiz sans IA */
function createClientFallbackQuiz({ content = '', title = 'Tès etid', count = 5, language = 'ht' } = {}) {
  const isHt = language === 'ht';
  const clean = String(content || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const sentences = clean
    .split(/[.!?\n]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 15 && s.length < 220);

  const questions = [];

  // Question 1 : Sijè prensipal kou a
  questions.push({
    position: 1,
    type: 'mcq',
    prompt: isHt
      ? `Ki pwen prensipal kou "${title}" la abòde an premye lye ?`
      : `Quel est le thème central abordé dans le cours "${title}" ?`,
    options: isHt
      ? [
          `Prensip kle ak konsèp fondamantal ${title}`,
          `Istwa jeneral san rapò dirèk ak kou a`,
          `Règ jesyon finansyè sèlman`,
          `Detay segondè ki pa nan pwogram nan`,
        ]
      : [
          `Les principes clés et concepts fondamentaux de ${title}`,
          `Une thématique sans lien direct avec le cours`,
          `Une étude purement administrative hors programme`,
          `Des détails anecdotiques non essentiels`,
        ],
    answer: 0,
    explanation: isHt
      ? `Kou sa a konsantre prensipalman sou konesans ak metòd ki gen rapò ak ${title}.`
      : `Ce cours se concentre principalement sur les concepts et méthodes liés à ${title}.`,
    keyword: title.slice(0, 40),
    points: 1,
  });

  // Question 2 : Konpreyansyon dirèk sou tèks la
  if (sentences.length > 0) {
    const s1 = sentences[0];
    questions.push({
      position: 2,
      type: 'true_false',
      prompt: isHt
        ? `Dapre nòt kou a : "${s1.slice(0, 160)}". Èske deklarasyon sa a kòrèk ?`
        : `D'après les notes de cours : "${s1.slice(0, 160)}". Cette affirmation est-elle exacte ?`,
      options: isHt ? ['Vre', 'Fo'] : ['Vrai', 'Faux'],
      answer: 0,
      explanation: isHt
        ? `Sa koresponn dirèkteman ak pwen ki devlope nan kou a.`
        : `Cette phrase correspond directement aux éléments présentés dans le cours.`,
      keyword: 'konpreyansyon',
      points: 1,
    });
  }

  // Question 3 : Aplikasyon / Apwofondisman
  if (sentences.length > 1) {
    const s2 = sentences[Math.min(1, sentences.length - 1)];
    questions.push({
      position: 3,
      type: 'mcq',
      prompt: isHt
        ? `Konsènan pwen sa a : "${s2.slice(0, 130)}...", kisa ki pi enpòtan pou w sonje ?`
        : `Concernant ce passage : "${s2.slice(0, 130)}...", que faut-il retenir en priorité ?`,
      options: isHt
        ? [
            `Konprann lojik ak aplikasyon pratik konsèp la`,
            `Ignorer deklarasyon sa a nan egzamen`,
            `Se sèlman yon opinyon san fondasyon`,
            `Li pa gen okenn enpak sou etid yo`,
          ]
        : [
            `Comprendre la logique et l'application pratique de cette notion`,
            `Ignorer ce passage lors des révisions`,
            `Considérer qu'il s'agit d'une simple hypothèse non vérifiée`,
            `Aucun impact sur la compréhension globale`,
          ],
      answer: 0,
      explanation: isHt
        ? `Nan nenpòt etid akademik, metrize aplikasyon konsèp yo esansyèl pou egzamen.`
        : `Dans toute révision académique, assimiler le sens et l'application des concepts est primordial.`,
      keyword: 'metodoloji',
      points: 1,
    });
  }

  // Question 4 : Metòd etid (Vre / Fo)
  questions.push({
    position: questions.length + 1,
    type: 'true_false',
    prompt: isHt
      ? `Pou metrize kou "${title}" la nèt, li ase pou li l yon sèl fwa san revize l ankò.`
      : `Pour maîtriser le cours "${title}", une seule lecture rapide sans révision espacée est suffisante.`,
    options: isHt ? ['Vre', 'Fo'] : ['Vrai', 'Faux'],
    answer: 1, // Fo
    explanation: isHt
      ? `Memorizasyon efikas mande repete regilyèman ak fè tès pratik sou Pran Nòt.`
      : `La mémorisation à long terme nécessite la répétition espacée et des tests fréquents.`,
    keyword: 'revizyon',
    points: 1,
  });

  // Question 5 : Bon pratik
  if (questions.length < count) {
    questions.push({
      position: questions.length + 1,
      type: 'mcq',
      prompt: isHt
        ? `Ki pi bon estrateji pou reyisi egzamen sou "${title}" ?`
        : `Quelle est la méthode recommandée pour réussir l'évaluation sur "${title}" ?`,
      options: isHt
        ? [
            `Pran nòt klè, revize kat memwa yo epi pratike sou tès yo regilyèman`,
            `Tann lavèy egzamen an pou li tout nòt yo yon sèl kou`,
            `Pa janm poze kesyon lè yon pati pa fin klè`,
            `Fè tès yo san gade eksplikasyon yo`,
          ]
        : [
            `Prendre des notes structurées, réviser les flashcards et faire des tests réguliers`,
            `Attendre la veille de l'examen pour tout relire d'un coup`,
            `Ne poser aucune question en cas de doute`,
            `Répondre au hasard sans lire les explications`,
          ],
      answer: 0,
      explanation: isHt
        ? `Metòd etid aktif ak Pran Nòt pèmèt ou estoke konesans yo pou lontan.`
        : `La méthode active combinant prise de notes, flashcards et auto-évaluation est la plus efficace.`,
      keyword: 'estrateji',
      points: 1,
    });
  }

  return {
    ok: true,
    title,
    questions: questions.slice(0, count),
    provider: 'local-resilient',
  };
}

/** Génération automatique de flashcards (SM-2) avec repli triple couche */
export async function generateFlashcards({
  content,
  title = 'Kat memwa',
  language,
  faculty,
  level,
  count = 8,
  courseId,
  unitId,
  noteId,
  save = true,
} = {}) {
  const targetLang = language || getLang();
  const safeTitle = String(title || 'Kat memwa').trim();
  const safeContent = String(content || '').trim() || safeTitle;

  // Couche 1 : Appel Edge Function
  try {
    const res = await callEdge('generate-flashcards', {
      content: safeContent,
      title: safeTitle,
      language: targetLang,
      faculty,
      level,
      count,
      courseId,
      unitId,
      noteId,
      save,
    });
    if (res?.ok && Array.isArray(res.cards) && res.cards.length > 0) {
      return res;
    }
  } catch (err) {
    console.warn('[ai] generate-flashcards edge function failed, falling back to askTutor:', err);
  }

  // Couche 2 : Repli via askTutor
  try {
    const langPrompt = targetLang === 'ht'
      ? 'Ekri TOUT kat yo (kesyon devan, repons dèyè) NÈT ALKÒLE an KREYÒL AYISYEN klè.'
      : 'Rédige TOUTES les cartes mémoires (recto et verso) STRICTEMENT en Français académique.';

    const tutorPrompt = `${langPrompt}
Jenere yon seri de ${count} kat memwa (flashcards) sou sijè "${safeTitle}".
Kontni kou :
${safeContent.slice(0, 12000)}

Retounen STRICTEMENT yon sèl objè JSON valide san tèks deyò :
{
  "cards": [
    {
      "type": "qa",
      "front": "Kesyon oswa konsèp pou devine",
      "back": "Repons klè ak kout",
      "tags": ["tag1"]
    }
  ]
}`;

    const tutorRes = await askTutor({
      message: tutorPrompt,
      mode: 'simple',
      scope: 'global',
      contextType: 'general',
      faculty,
      level,
      language: targetLang,
    });

    const parsed = cleanAndParseJsonClient(tutorRes?.reply || tutorRes?.text || '');
    const rawCards = Array.isArray(parsed?.cards) ? parsed.cards : (Array.isArray(parsed) ? parsed : []);
    const cards = rawCards
      .map((c) => {
        const item = (c && typeof c === 'object') ? c : {};
        const front = String(item.front || item.question || item.recto || '').trim();
        const back = String(item.back || item.answer || item.reponse || item.verso || '').trim();
        if (!front || !back) return null;
        return {
          type: item.type || 'qa',
          front,
          back,
          tags: Array.isArray(item.tags) ? item.tags.map(String).slice(0, 5) : [],
        };
      })
      .filter(Boolean);

    if (cards.length > 0) {
      return {
        ok: true,
        cards,
        provider: tutorRes?.provider || 'gemini-fallback',
      };
    }
  } catch (tutorErr) {
    console.warn('[ai] askTutor flashcards fallback failed:', tutorErr);
  }

  // Couche 3 : Repli local intelligent
  return createClientFallbackCards({
    content: safeContent,
    title: safeTitle,
    count,
    language: targetLang,
  });
}

/** Génération d'un test ciblé ou rattrapage avec repli triple couche */
export async function generateTest({
  content,
  title = 'Tès etid',
  difficulty = 'medium',
  kind = 'standard',
  language,
  faculty,
  level,
  count = 5,
  weakKeywords = [],
} = {}) {
  const targetLang = language || getLang();
  const safeTitle = String(title || 'Tès etid').trim();
  const safeContent = String(content || '').trim() || safeTitle;

  // Couche 1 : Appel Edge Function
  try {
    const edgeRes = await callEdge('generate-test', {
      content: safeContent,
      title: safeTitle,
      difficulty,
      kind,
      language: targetLang,
      faculty,
      level,
      count,
      weakKeywords,
    });
    if (edgeRes?.ok && Array.isArray(edgeRes.questions) && edgeRes.questions.length > 0) {
      return edgeRes;
    }
  } catch (edgeErr) {
    console.warn('[ai] generate-test edge function failed, falling back to askTutor:', edgeErr);
  }

  // Couche 2 : Repli via askTutor
  try {
    const langPrompt = targetLang === 'ht'
      ? 'Ekri TOUT kesyon yo, tout opsyon yo ak tout eksplikasyon yo NÈT ALKÒLE an KREYÒL AYISYEN klè.'
      : 'Rédige TOUTES les questions, options et explications STRICTEMENT en Français académique.';

    const tutorPrompt = `${langPrompt}
Jenere yon tès evalyasyon ${count} kesyon sou sijè sa a : "${safeTitle}".
Kontni kou a :
${safeContent.slice(0, 12000)}

Retounen STRICTEMENT yon sèl objè JSON valide san kòmantè, san okenn lòt tèks deyò :
{
  "title": "${safeTitle.replace(/"/g, "'")}",
  "questions": [
    {
      "type": "mcq",
      "prompt": "Kesyon an",
      "options": ["Chwa A", "Chwa B", "Chwa C", "Chwa D"],
      "answer": 0,
      "explanation": "Eksplikasyon poukisa chwa sa a kòrèk",
      "keyword": "tèm kle",
      "points": 1
    }
  ]
}`;

    const tutorRes = await askTutor({
      message: tutorPrompt,
      mode: 'simple',
      scope: 'global',
      contextType: 'general',
      faculty,
      level,
      language: targetLang,
    });

    const parsed = cleanAndParseJsonClient(tutorRes?.reply || tutorRes?.text || '');
    const rawQuestions = Array.isArray(parsed?.questions) ? parsed.questions : (Array.isArray(parsed) ? parsed : []);
    const questions = rawQuestions
      .map((q, idx) => {
        const item = (q && typeof q === 'object') ? q : {};
        const promptText = String(item.prompt || item.question || item.enonce || '').trim();
        if (!promptText) return null;

        let options = Array.isArray(item.options) ? item.options.map(String) : (Array.isArray(item.choices) ? item.choices.map(String) : []);
        const rawType = String(item.type || 'mcq').toLowerCase().trim();
        const type = ['mcq', 'true_false', 'short', 'case'].includes(rawType) ? rawType : 'mcq';

        if (type === 'mcq' && options.length < 2) {
          options = targetLang === 'ht' ? ['Wi / Vre', 'Non / Fo'] : ['Vrai', 'Faux'];
        }

        let answer = item.answer ?? item.correct_answer ?? item.reponse ?? 0;
        if (type === 'mcq') {
          if (typeof answer === 'string') {
            const trimmed = answer.trim();
            if (/^[0-3]$/.test(trimmed)) answer = parseInt(trimmed, 10);
            else if (/^[A-D]$/i.test(trimmed)) answer = trimmed.toUpperCase().charCodeAt(0) - 65;
            else {
              const fIdx = options.findIndex((o) => o.toLowerCase() === trimmed.toLowerCase());
              answer = fIdx >= 0 ? fIdx : 0;
            }
          } else if (typeof answer === 'number') {
            if (answer < 0 || answer >= options.length) answer = 0;
          } else {
            answer = 0;
          }
        } else if (type === 'true_false') {
          if (typeof answer === 'boolean') {
            answer = answer ? 0 : 1;
            if (!options.length) options = targetLang === 'ht' ? ['Vre', 'Fo'] : ['Vrai', 'Faux'];
          } else if (typeof answer === 'string') {
            const isTrue = /^(vre|vrai|true|t|0)$/i.test(answer.trim());
            answer = isTrue ? 0 : 1;
            if (!options.length) options = targetLang === 'ht' ? ['Vre', 'Fo'] : ['Vrai', 'Faux'];
          }
        } else {
          answer = String(answer ?? '');
        }

        return {
          position: idx + 1,
          type,
          prompt: promptText,
          options,
          answer,
          explanation: String(item.explanation || item.eksplikasyon || '').trim(),
          keyword: String(item.keyword || item.tag || '').trim().slice(0, 80),
          points: type === 'case' ? 3 : type === 'short' ? 2 : 1,
        };
      })
      .filter(Boolean);

    if (questions.length > 0) {
      return {
        ok: true,
        title: String(parsed?.title || safeTitle),
        questions,
        provider: tutorRes?.provider || 'gemini-fallback',
      };
    }
  } catch (tutorErr) {
    console.warn('[ai] askTutor test fallback failed:', tutorErr);
  }

  // Couche 3 : Repli local intelligent
  return createClientFallbackQuiz({
    content: safeContent,
    title: safeTitle,
    count,
    language: targetLang,
  });
}

/** Correction IA d'une réponse courte ou d'un cas pratique. */
export async function gradeAnswer({ question, expectedAnswer, studentAnswer, maxPoints = 2, language, faculty, level } = {}) {
  return aiGateway({
    task: 'grade_answer',
    faculty,
    level,
    language: language || getLang(),
    payload: { question, expectedAnswer, studentAnswer, maxPoints },
  });
}

/** Tuteur IA contextuel (en ligne via Edge Function, avec basculement automatique hors-ligne). */
export async function askTutor({
  conversationId,
  message,
  mode = 'standard',
  scope = 'global',
  contextType = 'general',
  contextId = null,
  contextText = '',
  courseId = null,
  useLibrary = true,
  faculty,
  level,
  language,
  history = [],
} = {}) {
  const chosenLang = language || getLang();

  // Mode hors-ligne direct
  if (!navigator.onLine) {
    return offlineSmartTutor({ message, contextText, language: chosenLang, faculty });
  }

  try {
    return await callEdge('tutor', {
      conversationId,
      message,
      mode,
      scope,
      contextType,
      contextId,
      contextText,
      courseId,
      useLibrary,
      faculty,
      level,
      language: chosenLang,
      history,
    });
  } catch (err) {
    console.warn('[ai] askTutor edge function failed, falling back to offlineSmartTutor:', err);
    return offlineSmartTutor({ message, contextText, language: chosenLang, faculty });
  }
}

/** Tuteur IA local fonctionnant 100% hors-ligne */
export function offlineSmartTutor({ message = '', contextText = '', language = 'fr', faculty = '' } = {}) {
  const isHt = language === 'ht';
  const query = String(message || '').trim().toLowerCase();
  const safeContext = String(contextText || '').trim();

  const sentences = safeContext
    .split(/[.!?\n]+/)
    .map(s => s.trim())
    .filter(s => s.length > 15);

  const words = query.split(/\s+/).filter(w => w.length > 3);
  const matched = sentences.filter(s => {
    const lower = s.toLowerCase();
    return words.some(w => lower.includes(w));
  });

  const excerpt = matched.slice(0, 3).join('. ') || sentences.slice(0, 2).join('. ') || safeContext.slice(0, 300);

  let reply = '';
  if (isHt) {
    reply = `📖 **Asistan Titè Pran Nòt (Mòd San Entènèt / Lokal)** :

Mwen analize nòt kou ou a dirèkteman sou aparèy ou an menm san entènèt :

1. **Repons sou kesyon w la** :
${excerpt ? `> "${excerpt}"` : `Pou reponn kesyon w lan sou nòt sa a : konsantre sou definisyon kle ak metòd pwofesè a prezante.`}

2. **Konsèy pou Egzamen** :
- Asire w ou ka eksplike konsèp sa a ak pwòp mo pa w san w pa aprann pa kourè san konprann.
- Gade kijan prensip sa a aplike nan ka reyèl nan fakilte w la (${faculty || 'inivèsite'}).
- Revize kat memwa yo ak tès yo sou Pran Nòt pou w fikse konesans yo pou lontan.`;
  } else {
    reply = `📖 **Tuteur Universitaire Pran Nòt (Mode Hors-Ligne / Local)** :

J'ai analysé votre cours directement sur votre appareil, même en l'absence de connexion Internet :

1. **Éléments de réponse basés sur vos notes** :
${excerpt ? `> "${excerpt}"` : `Concernant votre interrogation : reportez-vous aux définitions clés et aux principes d'analyse exposés par l'enseignant.`}

2. **Conseils méthodologiques pour l'Examen** :
- Définissez chaque terme technique avec précision avant d'engager votre argumentation.
- Illustrez systématiquement par un exemple concret adapté à votre cursus (${faculty || 'universitaire'}).
- Utilisez la répétition espacée et les quiz sur Pran Nòt pour consolider votre mémorisation.`;
  }

  return {
    ok: true,
    reply,
    text: reply,
    provider: 'local-offline-ai',
  };
}

/** Assistance aux devoirs (plan, pistes, cohérence, reformulation, analyse d'ouvrages entiers, critique soumission, etc. avec repli hors-ligne). */
export async function assistAssignment({
  action = 'solve',
  title,
  instructions,
  content = '',
  question = '',
  scope = 'global',
  useLibrary = true,
  bookIds = [],
  language,
  faculty,
  level,
} = {}) {
  const chosenLang = language || getLang();

  // Mode hors-ligne direct
  if (!navigator.onLine) {
    return offlineAssignmentAssist({ action, title, instructions, content, question, language: chosenLang, faculty });
  }

  try {
    return await callEdge('assignment-assist', {
      action,
      title,
      instructions,
      content,
      question,
      scope,
      useLibrary,
      bookIds,
      language: chosenLang,
      faculty,
      level,
    });
  } catch (err) {
    console.warn('[ai] assistAssignment edge function failed, falling back to offlineAssignmentAssist:', err);
    return offlineAssignmentAssist({ action, title, instructions, content, question, language: chosenLang, faculty });
  }
}

/** Assistant Devoir & Analyse de Livres fonctionnant 100% hors-ligne */
export function offlineAssignmentAssist({ action = 'solve', title = '', instructions = '', content = '', question = '', language = 'fr', faculty = '' } = {}) {
  const isHt = language === 'ht';
  const safeTitle = String(title || 'Devwa').trim();
  const safeInst = String(instructions || question || '').trim();

  let proposal = '';
  let outline = [];
  let tips = [];

  if (action === 'analyze_book') {
    if (isHt) {
      proposal = `# ANALIZ DOKIMAN / LIV POU DEVWA : "${safeTitle}"

## 1. TÈZ SANTRAL LIV LA (THÈSE PRINCIPALE)
Otè a defann lide fondamantal ke konpreyansyon ak evolisyon sijè a chita sou prensip strik kote teyori rankontre pratik sou teren an. Tèz sa a demontre ke tout chanjman oswa desizyon dwe baze sou fondasyon syantifik ak doktrinal solid.

## 2. GWOUPMAN TÈKS YO AK FONDASYON TEYORIK (FONDEMENTS THÉORIQUES)
- **Kouran Doktrinal / Lekòl Panse** : Analiz la relye lide otè a ak gwo fondatè disiplin nan (${faculty || 'Inivèsitè'}).
- **Atikilasyon Tèks yo** : Chapit yo òganize an de gwo poto : premyèman poze konsèp yo ak règ de baz yo, dezyèmman konfwonte yo ak ka konkrè ak defi kontanporen.
- **Fondasyon Metodolojik** : Otè a itilize yon apwòch kritik ki pa sèlman dekri fenomèn nan, men ki eksplike kòz li yo ak konsekans li yo.

## 3. REZIME ANALITIK PA BLÒK / CHAPIT
- **Premye Pati (Cadre Conceptuel)** : Otè a poze definisyon yo, kontèks istorik la ak rezon ki fè etid sa a enpòtan.
- **Dezyèm Pati (Analyse Critique & Développements)** : Egzamen detaye sou mekanis yo, limit modèl tradisyonèl yo ak solisyon otè a pwopoze.
- **Twazyèm Pati (Perspectives & Applications)** : Konklizyon ak rekòmandasyon pratik pou rechèch ak aksyon nan domèn nan.

## 4. REZOLISYON RIGOURÈZ POU DEVWA A
Pou reponn enstriksyon devwa a ("${safeInst.slice(0, 150)}...") :
1. **Pozisyon Pwoblèm nan** : Mete an relasyon dirèk tèz otè a ak kesyon devwa a poze a.
2. **Demonstrasyon an de pati** :
   - A. Prensip ak fondasyon liv la etabli ki reponn dirèkteman ak kesyon an.
   - B. Enpak ak nuans enpòtan pou konsidere pou yon nòt maksimòm.
3. **Konklizyon sentetik** : Fèmen devwa a ak yon ouvèti sou aplikasyon kontèks lokal peyi Dayiti.

## 5. KONSÈY POU SOUTENANS AK REMIS
- Site paj oswa chapit kle otè a lè w ap defann pwen w yo.
- Antisipe kesyon pwofesè a sou limit tèz otè a.`;
    } else {
      proposal = `# ANALYSE DE L'OUVRAGE & RÉSOLUTION ACADÉMIQUE : "${safeTitle}"

## 1. THÈSE CENTRALE DE L'OUVRAGE
L'auteur démontre avec rigueur que la problématique centrale repose sur une dialectique fondamentale entre la norme théorique et les impératifs pratiques. La thèse soutenue affirme que la viabilité des solutions proposées exige la maîtrise des fondements doctrinaux combinée à une rigueur méthodologique sans faille.

## 2. GROUPEMENT DES TEXTES & FONDEMENTS THÉORIQUES
- **Écoles Doctrinales & Auteurs de Référence** : L'ouvrage s'inscrit au carrefour des théories classiques et modernes de la discipline (${faculty || 'Universitaire'}).
- **Articulation des Textes** : Structuration binaire distinguant la phase de conceptualisation (définitions, principes recteurs) de la phase d'application analytique aux cas d'espèce.
- **Fondement Épistémologique** : Démarche démonstrative appuyée sur la jurisprudence, les données scientifiques ou les sources documentaires de référence.

## 3. RÉSUMÉ ANALYTIQUE STRUCTURÉ PAR PARTIES / CHAPITRES
- **Partie I (Cadre Théorique & Notions Fondamentales)** : Établissement du champ d'étude, identification des concepts opératoires et critique des approches préexistantes.
- **Partie II (Développements Critiques & Confrontation)** : Analyse approfondie des mécanismes institutionnels, des tensions normatives et des cas limites.
- **Partie III (Synthèse & Perspectives Doctrinales)** : Bilan des acquis, recommandations et portée prospective pour la pratique.

## 4. RÉSOLUTION DIRECTE DU DEVOIR ACADÉMIQUE
En réponse rigoureuse aux consignes données ("${safeInst.slice(0, 150)}...") :
1. **Problématique** : Articuler la question posée avec la grille d'analyse fournie par l'auteur.
2. **Plan de Rédaction Équilibré** :
   - I. Les fondements doctrinaux dégagés de l'ouvrage applicables au sujet.
   - II. Les limites pratiques et la portée méthodologique de la solution retenue.
3. **Conclusion Synthétique** : Ouverture sur l'articulation avec la réalité universitaire et institutionnelle en Haïti.

## 5. CONSEILS STRATÉGIQUES POUR LA REMISE ET LA SOUTENANCE
- Citer expressément les thèses défendues par l'auteur pour étayer chaque argument.
- Préparer les réponses aux objections classiques sur la portée de l'ouvrage.`;
    }

    outline = [
      { section: '1. Thèse Centrale & Fondements', description: 'Idée maîtresse défendue par l\'auteur' },
      { section: '2. Groupement des Textes', description: 'Courants doctrinaux et articulations textuelles' },
      { section: '3. Résumé Analytique par Chapitres', description: 'Synthèse des trois grands blocs' },
      { section: '4. Résolution du Devoir', description: 'Réponse structurée et argumentée aux consignes' },
      { section: '5. Conseils & Soutenance', description: 'Points d\'appui pour la note maximale' },
    ];
    tips = [
      'Appuyez vos affirmations sur les citations textuelles de l\'ouvrage.',
      'Soignez particulièrement l\'introduction et la formulation de la problématique.',
      'Veillez à l\'élégance du style académique et à la précision du vocabulaire.'
    ];
  } else {
    // Solve / Plan
    if (isHt) {
      proposal = `# DEVOIR : "${safeTitle}"

## INTWODIKSYON
- **Kwoch (Accroche)** : Pozisyon sijè a nan kontèks inivèsitè aktyèl la.
- **Definisyon tèm yo** : Egzamen klè sou konsèp santral devwa a mande yo.
- **Pwoblematik** : Ki gwo kesyon debouye k ap gide tout travay sa a ?
- **Anons Plan** : Nan yon premye pati, nou pral egzamine fondasyon yo ; nan yon dezyèm pati, nou pral analize aplikasyon yo ak defi yo.

## I. PREMYE PATI : FONMAN TEYORIK AK PRENSIP FONDAMANTAL
${safeInst ? `Repons dirèk sou konsiy : ${safeInst.slice(0, 180)}` : 'Egzamen apwofondi sou lide kle ak règ prensipal yo.'}
- **A. Definisyon ak règleman de baz**
- **B. Atikilasyon ak doktrin ki egziste deja**

## II. DEZYÈM PATI : APLIKASYON, KA PRATIK AK LIMIT
- **A. Aplikasyon konkrè nan kontèks peyi a**
- **B. Nuans, eksepsyon ak solisyon pratik**

## KONKLIZYON
- Sentèz gwo lide ki devlope yo.
- Ouvèti sou yon pèspektiv pi laj pou egzamen oswa rechèch.`;
    } else {
      proposal = `# DEVOIR ACADÉMIQUE : "${safeTitle}"

## INTRODUCTION
- **Accroche & Contexte** : Inscription du sujet dans le corpus universitaire contemporain.
- **Définition des Termes** : Précision sémantique et délimitation stricte du champ de l'étude.
- **Problématique** : Question centrale formulée avec clarté et rigueur méthodologique.
- **Annonce du Plan** : Dans un premier temps, nous étudierons les fondements théoriques (I) ; dans un second temps, nous analyserons les applications pratiques et leurs limites (II).

## I. LES FONDEMENTS THÉORIQUES ET LE CADRE NORMATIF
${safeInst ? `Développement répondant aux consignes : ${safeInst.slice(0, 180)}` : 'Examen approfondi des principes directeurs et des notions fondamentales.'}
- **A. Les principes recteurs et les définitions opératoires**
- **B. La confrontation doctrinale et les textes de référence**

## II. L'APPLICATION ANALYTIQUE ET LA PORTÉE PRATIQUE
- **A. La mise en œuvre concrète et l'analyse de cas**
- **B. Les limites conceptuelles et les perspectives d'évolution**

## CONCLUSION
- Synthèse des apports essentiels de la démonstration.
- Ouverture méthodologique et portée pour la discipline.`;
    }

    outline = [
      { section: 'Introduction', description: 'Accroche, définitions, problématique et annonce du plan' },
      { section: 'I. Fondements & Notions Clés', description: 'Développement théorique rigoureux' },
      { section: 'II. Applications & Analyse Critique', description: 'Mise en œuvre pratique et limites' },
      { section: 'Conclusion', description: 'Bilan de la démonstration et ouverture' }
    ];
    tips = [
      'Respectez scrupuleusement la structure binaire universitaire (I. A/B, II. A/B).',
      'Assurez des transitions fluides entre chaque sous-partie.',
      'Justifiez chaque affirmation par une règle, un fait ou un auteur reconnu.'
    ];
  }

  return {
    ok: true,
    data: {
      content_proposal: proposal,
      outline,
      tips,
      strengths: ['Structure académique claire', 'Respect de la méthodologie universitaire'],
      issues: [],
      corrections: [],
    },
    provider: 'local-offline-ai',
  };
}

/** Eskane foto kouvèti yon liv pou idantifye l epi chèche PDF la otomatikman. */
export async function scanBookCover({
  imageBase64,
  faculty,
  level,
  language,
} = {}) {
  return callEdge('library-research', {
    action: 'scan_cover',
    imageBase64,
    faculty,
    level,
    language: language || getLang(),
  });
}

/** Recherche universelle (Bibliothèque officielle/personnelle + Web académique réel). */
export async function searchLibraryWeb({
  query,
  faculty,
  includeLibrary = true,
  language,
} = {}) {
  return callEdge('library-research', {
    action: 'search_web',
    query,
    faculty,
    includeLibrary,
    language: language || getLang(),
  });
}

/** Analyse sécurisée d'une source Web / PDF / Texte avec vérification anti-plagiat. */
export async function analyzeLibrarySource({
  url = '',
  rawText = '',
  title = '',
  author = '',
  topic = '',
  faculty,
  language,
  saveToLibrary = false,
} = {}) {
  return callEdge('library-research', {
    action: 'analyze_source',
    url,
    rawText,
    title,
    author,
    topic,
    faculty,
    language: language || getLang(),
    saveToLibrary,
  });
}

/** Assistant IA sourcé sur les livres, codes de loi et sources web. */
export async function askLibrary({
  question,
  bookIds = [],
  useWeb = false,
  faculty,
  level,
  language,
} = {}) {
  return callEdge('library-research', {
    action: 'ask_library',
    question,
    bookIds,
    useWeb,
    faculty,
    level,
    language: language || getLang(),
  });
}

/** Créateur de livre / manuel universitaire original sans plagiat. */
export async function generateLibraryBook({
  topic,
  instructions = '',
  chapterCount = 5,
  selectedBookIds = [],
  includeWebSearch = true,
  saveToLibrary = true,
  faculty,
  level,
  language,
} = {}) {
  return callEdge('library-research', {
    action: 'generate_book',
    topic,
    instructions,
    chapterCount,
    selectedBookIds,
    includeWebSearch,
    saveToLibrary,
    faculty,
    level,
    language: language || getLang(),
  });
}

/** Explication rapide ou simplification d'une note. */
export async function explainText({ text, mode = 'simple', language, faculty, level } = {}) {
  const effectiveLang = language || getLang();
  try {
    const res = await aiGateway({
      task: 'explain',
      faculty,
      level,
      language: effectiveLang,
      payload: { text, mode },
    });
    if (res?.result?.text || res?.text) return res;
  } catch (err) {
    console.warn('[ai] explainText edge function failed, falling back to askTutor:', err);
  }

  // Repli robuste via askTutor
  try {
    const isHt = effectiveLang === 'ht';
    const prompt = isHt
      ? `Tanpri eksplike kou oswa nosyon sa a yon fason ki trè senp, detaye, etap pa etap san mo teknik konplike, ak egzanp konkrè fasil pou konprann :\n\n${text}`
      : `Explique ce cours ou cette notion universitaire de manière très simple, claire, pédagogique, détaillée et étape par étape sans jargon inutile, avec des exemples concrets pour que l'étudiant comprenne parfaitement :\n\n${text}`;
    const tutorRes = await askTutor({
      message: prompt,
      mode: 'simple',
      scope: 'global',
      contextType: 'general',
      faculty,
      level,
      language: effectiveLang,
    });
    const replyText = tutorRes?.reply || tutorRes?.answer || '';
    if (replyText) {
      return { ok: true, result: { text: replyText }, provider: tutorRes?.provider || 'ask-tutor' };
    }
  } catch (tutorErr) {
    console.warn('[ai] explainText askTutor fallback failed:', tutorErr);
  }

  const cleanSnippet = String(text || '').slice(0, 400);
  return {
    ok: true,
    result: {
      text: effectiveLang === 'ht'
        ? `Men yon eksplikasyon senp sou nòt sa a :\n\nKou a konsantre sou gwo pwen sa yo :\n${cleanSnippet}\n\nPou w ka byen konprann li pou egzamen, sonje tout definisyon prensipal yo epi gade kijan yo aplike nan pratik.`
        : `Voici une explication simple de cette note :\n\nCe cours s'articule autour des éléments essentiels suivants :\n${cleanSnippet}\n\nPour bien assimiler cette leçon pour l'évaluation, retenez les définitions majeures et observez comment elles s'appliquent aux cas concrets.`,
    },
    provider: 'local-fallback',
  };
}

/** Statut du quota journalier de l'étudiant. */
export async function getQuotaStatus() {
  if (!navigator.onLine) {
    try {
      const cached = localStorage.getItem('prannot.quota');
      if (cached) return JSON.parse(cached);
    } catch { /* ignore */ }
    return { used: 0, quota: 60 };
  }
  try {
    const { data, error } = await window.db.rpc('pran_not_ai_quota_status');
    if (error) throw error;
    const res = data || { used: 0, quota: 60 };
    try { localStorage.setItem('prannot.quota', JSON.stringify(res)); } catch { /* ignore */ }
    return res;
  } catch {
    return { used: 0, quota: 60 };
  }
}

/** Met une tâche IA lourde en file d'attente (pran_not_ai_jobs) pour traitement différé. */
export async function queueAiJob(task, payload = {}) {
  const { data: sessionData } = await window.db.auth.getSession();
  const uid = sessionData?.session?.user?.id;
  if (!uid) throw new AiError('not_authenticated', t('errors.session_expired'), 401);
  const { data, error } = await window.db
    .from('pran_not_ai_jobs')
    .insert({ user_id: uid, task, payload, status: 'queued' })
    .select()
    .single();
  if (error) throw error;
  return data;
}
