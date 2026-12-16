// Edge Function : process-note
// Pipeline en 3 étapes pour des notes de cours EXHAUSTIVES :
//   A. content_html  — version française universitaire complète (aucune compression)
//   B. content_html_ht — version créole haïtien complète (traduction/adaptation intégrale)
//   C. métadonnées JSON — titre, résumés, Q&R examen, questions professeur, etc.
// L'ancienne version produisait tout en un seul appel (8192 tokens max) : le modèle
// était physiquement incapable de restituer un cours entier dans les deux langues,
// donc il compressait le cours en un résumé — d'où la perte de contenu signalée.
import { handleOptions, jsonResponse, errorResponse } from '../_shared/cors.ts';
import { authenticateUser } from '../_shared/supabase.ts';
import { QuotaExceededError, runAiTask } from '../_shared/ai.ts';

// ~2h de cours transcrit en français/créole ≈ 80 000 caractères. L'ancienne limite
// (22 000) jetait silencieusement toute la fin du cours avant même l'analyse.
const INPUT_LIMIT = 90000;

function stripCodeFences(raw: string): string {
  let s = String(raw || '').trim();
  const fenced = s.match(/```(?:html)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) s = fenced[1].trim();
  s = s.replace(/^```(?:html)?\s*/i, '').replace(/```\s*$/i, '').trim();
  return s;
}

// Découpe un texte long en morceaux ~size caractères, en cassant de préférence après
// un saut de ligne ou une fin de phrase, avec `overlap` caractères du morceau
// précédent fournis comme contexte (à ne pas répéter).
function chunkPlainText(text: string, size: number, overlap = 350): { body: string; context: string }[] {
  const chunks: { body: string; context: string }[] = [];
  let pos = 0;
  while (pos < text.length) {
    let end = Math.min(pos + size, text.length);
    if (end < text.length) {
      const window = text.slice(pos, end);
      const lastNl = window.lastIndexOf('\n');
      const lastDot = window.lastIndexOf('. ');
      const cut = Math.max(lastNl, lastDot);
      if (cut > size * 0.5) end = pos + cut + (cut === lastDot ? 2 : 1);
    }
    const body = text.slice(pos, end);
    const context = chunks.length ? text.slice(Math.max(0, pos - overlap), pos) : '';
    chunks.push({ body, context });
    pos = end;
  }
  return chunks;
}

// Découpe du HTML en morceaux ~size caractères en cassant juste après une balise
// fermante, pour que chaque extrait traduit reste du HTML valide.
function chunkHtml(html: string, size: number): string[] {
  const chunks: string[] = [];
  let pos = 0;
  while (pos < html.length) {
    let end = Math.min(pos + size, html.length);
    if (end < html.length) {
      const window = html.slice(pos, end);
      const lastClose = Math.max(
        window.lastIndexOf('</ul>'), window.lastIndexOf('</ol>'),
        window.lastIndexOf('</p>'), window.lastIndexOf('</li>'),
        window.lastIndexOf('</blockquote>'),
      );
      const gt = lastClose >= 0 ? window.indexOf('>', lastClose) : -1;
      if (lastClose > size * 0.4 && gt > 0) end = pos + gt + 1;
    }
    chunks.push(html.slice(pos, end));
    pos = end;
  }
  return chunks.filter((c) => c.trim().length > 0);
}

// Si le modèle a été coupé par la limite de tokens au milieu d'une balise ou d'une
// ligne, on rogne proprement jusqu'à la dernière balise fermée complète.
function stripTrailingPartial(html: string): string {
  // Rogne uniquement une balise laissée ouverte par une coupure de tokens
  // (ex: "…<stro"). On ne supprime PAS le texte situé après la dernière balise
  // fermée : quand un extrait source finit au milieu d'un élément, ce texte est
  // une traduction valide qu'il faut conserver.
  let s = html.trimEnd();
  const lastGt = s.lastIndexOf('>');
  const lastLt = s.lastIndexOf('<');
  if (lastLt > lastGt) s = s.slice(0, lastLt);
  return s;
}

function htmlBodyBlocks(html: string): string[] {
  return Array.from(String(html || '').matchAll(/<(?:p|li|blockquote)\b[^>]*>([\s\S]*?)<\/(?:p|li|blockquote)>/gi))
    .map((match) => match[1].replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'").replace(/\s+/g, ' ').trim())
    .filter((text) => text.length >= 24);
}

function emptyHtmlSections(html: string, minBodyChars = 32): string[] {
  const source = String(html || '');
  const headings = Array.from(source.matchAll(/<h([23])\b[^>]*>([\s\S]*?)<\/h\1>/gi));
  return headings.flatMap((heading, index) => {
    const level = heading[1];
    const start = (heading.index || 0) + heading[0].length;
    const end = headings[index + 1]?.index ?? source.length;
    const sectionHtml = source.slice(start, end);

    // A parent h2 may organize h3 subsections without its own paragraph.
    if (level === '2' && /<h3\b/i.test(sectionHtml)) return [];

    const body = sectionHtml
      .replace(/<br\s*\/?\s*>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;|&#160;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/\s+/g, ' ')
      .trim();
    if (body.length >= minBodyChars) return [];

    const title = heading[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    return title ? [title] : [`section ${index + 1}`];
  });
}

function hasCompleteStudyBody(html: string, sourceText: string): boolean {
  const bodyLength = htmlBodyBlocks(html).join(' ').length;
  const minBodyLength = Math.min(900, Math.max(120, Math.floor(sourceText.length * 0.18)));
  return bodyLength >= minBodyLength && emptyHtmlSections(html).length === 0;
}

function buildFrenchRepairPrompt(sourceText: string, emptySections: string[]): string {
  return `La version précédente était incomplète : ces sections avaient un titre mais aucune explication : ${emptySections.join(' ; ')}.
Reprends le cours depuis la source et produis une nouvelle fiche HTML complète. Chaque titre de sous-section doit être suivi d'au moins un paragraphe ou point de liste qui explique une information réellement présente dans la source. Supprime les sections auxquelles la source ne donne aucune réponse. N'invente aucune précision juridique et ne transforme pas « ordonner l'ouverture » en un mécanisme plus précis si la source ne le dit pas. Signale brièvement les passages dont le sens reste incertain comme « passage à vérifier sur l'enregistrement ».
Réponds uniquement avec le HTML propre (<h2>, <h3>, <p>, <ul>, <li>, <strong>, <em>, <blockquote>), sans balises vides ni texte autour.

SOURCE DU COURS :
${sourceText}`;
}

function sourcePoints(text: string): string[] {
  return String(text || '').replace(/\r/g, '')
    .split(/\n+|(?<=[.!?;])\s+/)
    .map((part) => part.replace(/^[-*•\d.)\s]+/, '').trim())
    .filter((part) => part.length >= 24);
}

// Metadata needs broad coverage, but should not send a full two-hour transcript
// into a second, redundant model call. Sample evenly so the first, middle and last
// topics all inform the compact summary and exam points.
function compactMetadataSource(text: string, maxChars = 12000): string {
  if (text.length <= maxChars) return text;
  const sampleCount = 8;
  const sampleSize = Math.floor(maxChars / sampleCount);
  const lastStart = Math.max(0, text.length - sampleSize);
  return Array.from({ length: sampleCount }, (_, i) => {
    const start = Math.floor((lastStart * i) / (sampleCount - 1));
    let end = Math.min(text.length, start + sampleSize);
    const boundary = text.lastIndexOf('\n', end);
    if (boundary > start + sampleSize * 0.65) end = boundary;
    return `[Extrait ${i + 1}/${sampleCount}] ${text.slice(start, end).trim()}`;
  }).join('\n\n');
}

function ensureStudyMetadata(meta: Record<string, unknown>, html: string, rawText: string): Record<string, unknown> {
  const points = Array.from(new Set([...htmlBodyBlocks(html), ...sourcePoints(rawText)]));
  const existing = Array.isArray(meta.takeaways)
    ? meta.takeaways.map((x) => String(x || '').trim()).filter((x) => x.length >= 12)
    : [];
  meta.takeaways = Array.from(new Set([...existing, ...points])).slice(0, 6);
  if (!String(meta.title || '').trim()) meta.title = (points[0] || rawText).slice(0, 80);
  if (!String(meta.summary || '').trim()) meta.summary = points.slice(0, 4).join('\n\n') || rawText.slice(0, 700);
  if (!String(meta.simple_explanation_fr || '').trim()) meta.simple_explanation_fr = points.slice(0, 3).join(' ') || rawText.slice(0, 500);
  if (!Array.isArray(meta.keywords) || !meta.keywords.length) {
    meta.keywords = Array.from(new Set(points.flatMap((p) => p.match(/\b[\p{L}][\p{L}-]{5,}\b/gu) || []))).slice(0, 6);
  }
  if (!Array.isArray(meta.exam_qa) || !meta.exam_qa.length) {
    meta.exam_qa = points.slice(0, 3).map((point) => ({
      question: 'Expliquez le point essentiel présenté dans le cours.',
      answer: point,
      explanation: 'La réponse reprend les éléments effectivement présents dans le cours.',
    }));
  }
  return meta;
}

// Petit pool de concurrence pour ne pas dépasser les limites RPM des fournisseurs.
async function runPool<T>(items: T[], concurrency: number, worker: (item: T, index: number) => Promise<string>): Promise<string[]> {
  const results: string[] = new Array(items.length);
  let next = 0;
  async function lane() {
    while (next < items.length) {
      const i = next++;
      results[i] = await worker(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, lane));
  return results;
}

function buildFrenchPrompt(rawText: string): string {
  return `Tu es l'analyste académique d'élite de Pran Nòt, la plateforme d'étude des universités haïtiennes.
Le texte brut ci-dessous provient d'une transcription audio (ou de notes prises) en amphithéâtre, avec un professeur d'université en Haïti qui mélange naturellement français et créole haïtien.

MISSION : Transforme ce texte brut en un COURS UNIVERSITAIRE COMPLET, FIDÈLE ET EXHAUSTIF, rédigé EXCLUSIVEMENT EN FRANÇAIS ACADÉMIQUE soigné, sous forme de HTML propre.

RÈGLES ABSOLUES :

1. EXHAUSTIVITÉ TOTALE — RÈGLE NUMÉRO 1 :
   - Restitue TOUT le contenu du cours : chaque notion, chaque définition, chaque distinction, chaque exemple, chaque chiffre, chaque débat, chaque digression pédagogique.
   - Couvre chaque point réel avec une explication complète, mais reste concise : ne répète pas les idées et n'ajoute aucun exemple absent de la source.
   - Un étudiant qui n'était PAS en classe doit pouvoir réviser l'intégralité du cours pour son examen UNIQUEMENT avec ton document, sans rien manquer.
   - Ne laisse jamais un titre sans explication ni une liste vide. Omet les sections absentes du cours.

2. FIDÉLITÉ AU SENS DU PROFESSEUR :
   - Ne modifie JAMAIS le sens enseigné. Ne rajoute pas de notions que le professeur n'a pas abordées.
   - Ne complète jamais une expression juridique imprécise avec une règle connue de mémoire. Par exemple, ne précise pas l'objet d'une « ouverture » si le professeur ne l'a pas nommé.
   - Conserve rigoureusement TOUS les noms propres (auteurs, philosophes, juristes, médecins, scientifiques, personnalités haïtiennes et internationales), TOUS les articles de loi, numéros de décrets, dates, formules, pourcentages et citations exactes.
   - Ne supprime JAMAIS un nom propre sous prétexte d'incertitude orthographique : restitue-le avec la forme académique la plus probable et intègre-le dans son contexte.

3. TRAITEMENT DU CRÉOLE ET DU CODE-SWITCHING :
   - Comprends parfaitement le créole haïtien parlé. Toute explication donnée en créole par le professeur doit être intégralement restituée en français académique — JAMAIS traitée comme du bruit.
   - La transcription peut contenir des mots mal reconnus, surtout dans les passages créoles. Reconstitue uniquement ce que le contexte permet d'affirmer. Si une phrase reste incompréhensible, indique brièvement « passage à vérifier sur l'enregistrement » et ne la transforme pas en notion de droit.
   - Distingue les explications du professeur, les questions des étudiants et le bruit de transcription. Ne présente pas une question ou une répétition comme une règle enseignée.
   - Élimine uniquement le vrai bruit : tests de micro, bavardages hors-sujet sans lien avec le cours, répétitions de transcription ("euh", phrases dupliquées par la reconnaissance vocale).

4. STRUCTURE HTML OBLIGATOIRE (uniquement <h2>, <h3>, <p>, <ul>, <li>, <ol>, <strong>, <em>, <blockquote> — aucune autre balise, aucun texte avant ou après le HTML) :
   <h2>1. Introduction et contexte du cours</h2>
   <h2>2. Développement principal et notions clés</h2> — avec des <h3> par thème/étape du raisonnement, en suivant l'ordre réel du cours. Chaque notion importante : <ul><li><strong>Notion</strong> : explication complète avec les détails donnés par le professeur.</li></ul>
   <h2>3. Auteurs, textes et références cités par le professeur</h2> (même si la liste est courte, cite-les tous)
   <h2>4. Exemples pratiques et cas concrets</h2>
   <h2>5. Points essentiels à maîtriser pour l'examen</h2>
   Si une section est vide parce que le professeur n'a rien dit de correspondant, omets-la plutôt que d'inventer.

5. Pas de phrases de remplissage ni de répétitions. Préserve toutes les informations réelles sans gonfler artificiellement le texte.

Texte brut du cours à traiter :
${rawText}`;
}

function buildFrenchChunkPrompt(chunk: { body: string; context: string }, index: number, total: number): string {
  return `Tu es l'analyste académique d'élite de Pran Nòt. Le texte ci-dessous est l'EXTRAIT ${index}/${total} d'une transcription audio d'un cours d'université en Haïti (français/créole mêlés).

MISSION : Transforme cet extrait en HTML de cours universitaire COMPLET ET EXHAUSTIF, EN FRANÇAIS ACADÉMIQUE.

RÈGLES ABSOLUES :
1. Restitue chaque notion, définition, distinction, exemple, chiffre et référence de l'extrait avec une explication complète, sans laisser de titre vide ni répéter la même idée.
2. Couvre UNIQUEMENT le contenu de l'extrait ${index}/${total} : pas d'introduction générale du cours (sauf si elle est dans cet extrait), pas de conclusion globale, pas de section "Points essentiels pour l'examen" (elle sera produite à la fin par une autre étape).
3. Utilise <h3> pour les thèmes de cet extrait, avec <p>, <ul>, <li>, <strong>, <blockquote>. PAS de <h2> ici : les grandes sections sont gérées au niveau du document complet — commence directement par les <h3>. Si l'extrait commence au milieu d'une phrase, commence simplement par restituer son contenu.
4. Conserve les noms propres, articles, chiffres, formules et citations clairement présents. Restitue les explications créoles compréhensibles en français. Ne complète jamais une expression juridique imprécise avec une règle connue de mémoire : ne précise pas l'objet d'une « ouverture » si l'extrait ne le nomme pas. Ne corrige pas une phrase incertaine en inventant un fait juridique. Élimine seulement le bruit réel et les répétitions. Sois concis sans omettre de point de cours compréhensible.
5. Réponds UNIQUEMENT avec le HTML, sans texte avant ni après, sans markdown.
${chunk.context ? `
CONTEXTE des ~350 caractères précédents (pour comprendre la continuité — NE PAS le restituer, il est déjà couvert) :
...${chunk.context}
` : ''}
EXTRAIT ${index}/${total} À TRAITER :
${chunk.body}`;
}

function buildCreolePrompt(frenchHtml: string): string {
  return `Ou se tradiktè pedagogik elit Pran Nòt, ki ekri yon vrè kreyòl ayisyen natif natal, limpid e natirèl (otograf ofisyèl).

MISION : Eksplike tout fich kou fransè anba a an Kreyòl ayisyen natirèl pou yon etidyan ka konprann kou a. Kenbe menm pwen yo, menm lòd la ak menm enfòmasyon yo, san ou pa ajoute sa sous la pa di.

RÈG ABSOLI :
1. Kenbe chak konsèp, definisyon, egzanp, atik, chif ak non ki nan fich la. Pa repete menm pwen an pou fè tèks la parèt pi long.
2. Ekri an Kreyòl ayisyen natirèl ak òtograf ofisyèl. Pa tradui mo pou mo. Eksplike tèm teknik yo nan fraz Kreyòl ki klè; kite non pwòp, sitasyon, non lwa ak tèm legal ki dwe rete an franse yo egzakteman jan yo ye.
3. Pa envante ni ranpli yon pasaj ki pa klè. Si fich fransè a make yon pasaj pou verifye, konsève siy avètisman an nan Kreyòl.
4. Konsève EGZATEMAN menm estrikti HTML la (<h2>, <h3>, <p>, <ul>, <li>, <ol>, <strong>, <em>, <blockquote>), menm lòd seksyon yo.
5. Reponn SÈLMAN ak HTML la, san okenn tèks anvan ni apre.

Fichen fransè pou tradui :
${frenchHtml}`;
}

function buildCreoleChunkPrompt(htmlChunk: string, index: number, total: number): string {
  return `Ou se tradiktè pedagogik elit Pran Nòt, ki ekri yon vrè kreyòl ayisyen natif natal (otograf ofisyèl).

MISION : Eksplike an Kreyòl ayisyen natirèl tout pwen ki nan ekstre HTML ${index}/${total} anba a, san ajoute enfòmasyon.

RÈG ABSOLI :
1. Kenbe chak konsèp, definisyon, egzanp, atik, chif ak non ki nan ekstre a. Pa repete lide pou fè tèks la pi long.
2. Ekri an Kreyòl ayisyen natirèl ak òtograf ofisyèl, pa tradui mo pou mo. Eksplike tèm teknik yo an Kreyòl; konsève non pwòp ak sitasyon legal yo jan yo ye.
3. Pa envante ni ranpli yon pasaj ki pa klè.
4. Konsève EGZATEMAN menm baliz HTML yo (<h3>, <p>, <ul>, <li>, <ol>, <strong>, <em>, <blockquote>) nan menm lòd.
5. Si ekstre a kòmanse oswa fini nan mitan yon fraz, tradui sa ki la a san ou pa ajoute anyen.
6. Reponn SÈLMAN ak HTML la, san tèks anvan ni apre, san okenn makdoun.

EKSTRE ${index}/${total} POU TRADUI :
${htmlChunk}`;
}

function buildMetaPrompt(rawText: string, coursesJson: string, highlightedTerms: string[]): string {
  return `Tu es l'analyste académique de Pran Nòt. Produis les métadonnées pédagogiques à partir des extraits représentatifs du cours ci-dessous. Le contenu détaillé complet est déjà structuré séparément.

RÈGLES :
- "title" et "title_ht" : titre thématique précis et académique de la séance — INTERDICTION STRICTE de retourner une date.
- "summary" (Français) : 1 à 2 paragraphes courts, sans répéter les notes détaillées.
- "summary_ht" (Kreyòl) : 3 à 5 phrases simples et naturelles, sans HTML.
- "simple_explanation_fr" : explication claire en 2 à 4 phrases, sans jargon.
- "simple_explanation_ht" : eksplikasyon senp an 2 a 4 fraz natirèl.
- "exam_qa" : 3 questions avec réponses courtes, fondées uniquement sur les notions ci-dessous.
- "questions_for_professor" : 2 questions précises liées au contenu.
- "corrections" : erreurs probables de transcription corrigées (noms propres, termes techniques).
- "homework" : devoirs ou travaux explicitement mentionnés par le professeur (liste vide si aucun).
- "implied_points" : déductions implicites formulées sobrement.
- Ne précise jamais une règle ou l'objet d'une expression juridique si les extraits ne le disent pas explicitement ; formule une réserve si le passage reste ambigu.
- "takeaways" : 4 à 6 points concrets, avec une explication courte pour chaque point.
- "keywords" : 4 à 6 mots-clés du cours.

Cours existants de l'étudiant : ${coursesJson}

Retourne STRICTEMENT ce JSON valide, sans texte avant ni après :
{
  "title": "Titre académique précis en Français",
  "title_ht": "Tit akademik presi an Kreyòl",
  "summary": "Résumé académique en 2-3 paragraphes (Français)",
  "summary_ht": "Rezime kout 4-6 fraz (Kreyòl)",
  "simple_explanation_fr": "Explication simple étape par étape (Français)",
  "simple_explanation_ht": "Eksplikasyon senp etap pa etap (Kreyòl)",
  "takeaways": ["Point clé 1", "Point clé 2", "Point clé 3", "Point clé 4"],
  "keywords": ["mot-clé 1", "mot-clé 2", "mot-clé 3", "mot-clé 4"],
  "corrections": [
    { "original": "forme approximative", "corrected": "forme exacte", "reason": "erreur de transcription" }
  ],
  "homework": [
    { "title": "Travail mentionné", "due_hint": "Échéance", "description": "Consignes" }
  ],
  "research_topics": ["Thème à approfondir"],
  "implied_points": ["Idée implicite"],
  "exam_qa": [
    {
      "question": "Question d'examen",
      "answer": "Réponse modèle complète et rigoureuse",
      "explanation": "Critères de notation et pièges"
    }
  ],
  "questions_for_professor": [
    {
      "question": "Question précise",
      "purpose": "Ce qu'elle clarifie",
      "hint": "Point à écouter"
    }
  ],
  "term_definitions": [
    {
      "term": "Terme souligné",
      "definition_fr": "Définition académique en français",
      "explanation_fr": "Explication avec exemple en français",
      "definition_ht": "Definisyon an Kreyòl",
      "explanation_ht": "Eksplikasyon ak egzanp an Kreyòl"
    }
  ],
  "suggested_course_id": "uuid du cours le plus pertinent parmi les cours existants, ou null"
}
${highlightedTerms.length ? `\nMOTS / CONCEPTS SOULIGNÉS PAR L'ÉTUDIANT (À DÉFINIR OBLIGATOIREMENT DANS "term_definitions") : ${highlightedTerms.join(', ')}\n` : ''}
Extraits du cours (début, milieu et fin) :
${rawText}`;
}

Deno.serve(async (req) => {
  const opt = handleOptions(req);
  if (opt) return opt;

  try {
    const auth = await authenticateUser(req);
    if ('error' in auth) return errorResponse(String(auth.error), 'Non authentifié', auth.status);

    const body = await req.json();
    const rawTextFull = String(body.rawText || '').trim();
    if (!rawTextFull) return errorResponse('invalid_input', 'Texte brut manquant.', 400);
    const rawText = rawTextFull.slice(0, INPUT_LIMIT);

    const faculty = body.faculty || auth.profile?.faculty_id || 'autre';
    const level = body.level || auth.profile?.level || 'L1';
    const language = body.language || auth.profile?.language || 'ht';
    const mode = String(body.mode || 'standard');
    const highlightedTerms = Array.isArray(body.highlightedTerms)
      ? body.highlightedTerms.map((t: unknown) => String(t || '').trim()).filter(Boolean).slice(0, 20)
      : [];

    let courses = Array.isArray(body.courses) ? body.courses : [];
    if (!courses.length) {
      const { data: cRows } = await auth.admin
        .from('pran_not_courses')
        .select('id, name, professor')
        .eq('user_id', auth.user.id)
        .eq('archived', false);
      courses = cRows || [];
    }
    const coursesJson = JSON.stringify(courses.map((c: { id: string; name: string }) => ({ id: c.id, name: c.name })));

    const baseParams = {
      faculty,
      level,
      language,
    };

    // ---------- Étapes A + C en parallèle : version française exhaustive & métadonnées ----------
    // (C ne dépend pas de A ; les lancer ensemble divise presque par deux le temps d'attente.)
    const metaPromise = runAiTask(auth.admin, auth.user.id, auth.profile?.ai_daily_quota || 500, {
      ...baseParams,
      task: 'process_note',
      prompt: buildMetaPrompt(compactMetadataSource(rawText), coursesJson, highlightedTerms),
      expectJson: true,
      maxTokens: 4096,
      cacheKeyPayload: { stage: 'meta', rawText, mode, language },
    }).then((metaOut) => {
      const rawMeta = Array.isArray(metaOut.result) ? metaOut.result[0] : metaOut.result;
      return (rawMeta && typeof rawMeta === 'object' ? rawMeta : {}) as Record<string, unknown>;
    }).catch((metaErr) => {
      console.warn('[process-note] metadata stage failed, degrading gracefully:', metaErr);
      return {} as Record<string, unknown>;
    });

    // NB : les étapes HTML utilisent la tâche 'process_note_html', qui n'a PAS de prompt
    // système seedé (celui de 'process_note' impose « Réponds uniquement en JSON valide »,
    // ce qui cassait la génération HTML). La langue est forcée par étape ('fr'/'ht') pour
    // que la règle de langue système ne contredise pas la langue de sortie attendue.
    const FR_CHUNK = 9000;
    let contentHtml = '';
    let frProvider = '';
    let frCached = false;
    if (rawText.length <= FR_CHUNK) {
      const frOut = await runAiTask(auth.admin, auth.user.id, auth.profile?.ai_daily_quota || 500, {
        ...baseParams,
        language: 'fr',
        task: 'process_note_html',
        prompt: buildFrenchPrompt(rawText),
        expectJson: false,
        maxTokens: Math.min(5200, Math.max(2000, Math.ceil(rawText.length / 2))),
        cacheKeyPayload: { stage: 'fr', rawText, mode, language },
      });
      contentHtml = stripTrailingPartial(stripCodeFences(String((frOut.result as { text?: string })?.text || '')));
      frProvider = String(frOut.provider || '');
      frCached = Boolean(frOut.cached);
      if (!hasCompleteStudyBody(contentHtml, rawText)) {
        const missingSections = emptyHtmlSections(contentHtml);
        const repairOut = await runAiTask(auth.admin, auth.user.id, auth.profile?.ai_daily_quota || 500, {
          ...baseParams,
          language: 'fr',
          task: 'process_note_html',
          prompt: buildFrenchRepairPrompt(rawText, missingSections.length ? missingSections : ['Développement principal']),
          expectJson: false,
          maxTokens: Math.min(5200, Math.max(2000, Math.ceil(rawText.length / 2))),
          cacheKeyPayload: { stage: 'fr-repair', rawText, missingSections, mode, language },
        });
        const repairedHtml = stripTrailingPartial(stripCodeFences(String((repairOut.result as { text?: string })?.text || '')));
        if (hasCompleteStudyBody(repairedHtml, rawText)) {
          contentHtml = repairedHtml;
          frProvider = String(repairOut.provider || frProvider);
          frCached = Boolean(repairOut.cached);
        }
      }
    } else {
      // Cours long : découpage en morceaux. Un seul appel de 16k tokens ne peut pas
      // restituer exhaustivement 60-90k caractères — la fin serait tronquée en silence.
      const chunks = chunkPlainText(rawText, FR_CHUNK);
      const parts = await runPool(chunks, 2, async (chunk, i) => {
        const out = await runAiTask(auth.admin, auth.user.id, auth.profile?.ai_daily_quota || 500, {
          ...baseParams,
          language: 'fr',
          task: 'process_note_html',
          prompt: buildFrenchChunkPrompt(chunk, i + 1, chunks.length),
          expectJson: false,
          maxTokens: Math.min(5200, Math.max(2000, Math.ceil(chunk.body.length / 2))),
          cacheKeyPayload: { stage: 'fr-chunk', idx: i, body: chunk.body, context: chunk.context, mode, language },
        });
        frProvider = frProvider || String(out.provider || '');
        let partHtml = stripTrailingPartial(stripCodeFences(String((out.result as { text?: string })?.text || '')));
        if (!hasCompleteStudyBody(partHtml, chunk.body)) {
          const missingSections = emptyHtmlSections(partHtml);
          const repairOut = await runAiTask(auth.admin, auth.user.id, auth.profile?.ai_daily_quota || 500, {
            ...baseParams,
            language: 'fr',
            task: 'process_note_html',
            prompt: buildFrenchRepairPrompt(`${chunk.context ? `Contexte précédent, ne pas répéter :\n${chunk.context}\n\n` : ''}Extrait à traiter :\n${chunk.body}`, missingSections.length ? missingSections : ['Développement principal']),
            expectJson: false,
            maxTokens: Math.min(5200, Math.max(2000, Math.ceil(chunk.body.length / 2))),
            cacheKeyPayload: { stage: 'fr-chunk-repair', idx: i, body: chunk.body, missingSections, mode, language },
          });
          const repairedHtml = stripTrailingPartial(stripCodeFences(String((repairOut.result as { text?: string })?.text || '')));
          if (hasCompleteStudyBody(repairedHtml, chunk.body)) {
            partHtml = repairedHtml;
            frProvider = String(repairOut.provider || frProvider);
          }
        }
        return partHtml;
      });
      if (parts.some((part, i) => !hasCompleteStudyBody(part, chunks[i].body))) {
        throw new Error('incomplete_french_chunk');
      }
      const joined = parts.join('\n');
      contentHtml = joined ? `<h2>Déroulement détaillé du cours</h2>\n${joined}` : '';
    }
    const frenchBody = htmlBodyBlocks(contentHtml).join(' ');
    if (frenchBody.length < Math.min(900, Math.max(120, Math.floor(rawText.length * 0.18))) || emptyHtmlSections(contentHtml).length > 0) {
      throw new Error('empty_french_content');
    }

    // ---------- Étape B : version créole intégrale ----------
    // Si elle échoue, on continue : le client sait produire un repli créole.
    let contentHtmlHt = '';
    try {
      const HT_CHUNK = 11000;
      if (contentHtml.length <= HT_CHUNK) {
        const htOut = await runAiTask(auth.admin, auth.user.id, auth.profile?.ai_daily_quota || 500, {
          ...baseParams,
          language: 'ht',
          task: 'process_note_html',
          prompt: buildCreolePrompt(contentHtml),
          expectJson: false,
          maxTokens: Math.min(5200, Math.max(2000, Math.ceil(contentHtml.length / 2))),
          cacheKeyPayload: { stage: 'ht', srcLen: contentHtml.length, src: contentHtml.slice(0, 12000), mode, language },
        });
        const htCandidate = stripTrailingPartial(stripCodeFences(String((htOut.result as { text?: string })?.text || '')));
        if (htCandidate.replace(/<[^>]+>/g, ' ').trim().length >= 120) {
          contentHtmlHt = htCandidate;
        }
      } else {
        // Traduction intégrale par morceaux : aucun passage ne doit être abandonné.
        const chunks = chunkHtml(contentHtml, HT_CHUNK);
        const parts = await runPool(chunks, 2, async (chunk, i) => {
          const out = await runAiTask(auth.admin, auth.user.id, auth.profile?.ai_daily_quota || 500, {
            ...baseParams,
            language: 'ht',
            task: 'process_note_html',
            prompt: buildCreoleChunkPrompt(chunk, i + 1, chunks.length),
            expectJson: false,
            maxTokens: Math.min(5200, Math.max(2000, Math.ceil(chunk.length / 2))),
            cacheKeyPayload: { stage: 'ht-chunk', idx: i, src: chunk.slice(0, 12000), srcLen: chunk.length, mode, language },
          });
          return stripTrailingPartial(stripCodeFences(String((out.result as { text?: string })?.text || '')));
        });
        const joinedHt = parts.filter((part) => part && part.replace(/<[^>]+>/g, ' ').trim().length > 4).join('\n');
        if (joinedHt.replace(/<[^>]+>/g, ' ').trim().length >= 120) {
          contentHtmlHt = joinedHt;
        }
      }
    } catch (htErr) {
      console.warn('[process-note] creole stage failed, continuing without content_html_ht:', htErr);
    }

    // ---------- Étape C : métadonnées pédagogiques (lancée en parallèle de A) ----------
    const meta = ensureStudyMetadata(await metaPromise, contentHtml, rawText);

    const validCourseId = courses.some((c: { id: string }) => c.id === meta?.suggested_course_id)
      ? String(meta.suggested_course_id)
      : null;

    const structured: Record<string, unknown> = {
      ...meta,
      content_html: contentHtml,
      content_html_ht: contentHtmlHt,
      suggested_course_id: validCourseId,
    };

    if (body.noteId) {
      const contentText = contentHtml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      await auth.admin
        .from('pran_not_notes')
        .update({
          title: String(structured.title || 'Nòt'),
          summary: String(structured.summary || ''),
          content_html: contentHtml,
          content_text: contentText,
          structured,
          ai_course_suggestion: validCourseId,
          status: 'ready',
        })
        .eq('id', body.noteId)
        .eq('user_id', auth.user.id);

      const kwList = Array.isArray(structured.keywords) ? structured.keywords.slice(0, 10) : [];
      for (const kw of kwList) {
        const term = String(kw || '').trim();
        if (!term) continue;
        let q = auth.admin
          .from('pran_not_keywords')
          .select('id')
          .eq('user_id', auth.user.id)
          .ilike('term', term);
        q = validCourseId ? q.eq('course_id', validCourseId) : q.is('course_id', null);
        const { data: existingKw } = await q.maybeSingle();
        if (!existingKw) {
          await auth.admin.from('pran_not_keywords').insert({
            user_id: auth.user.id,
            course_id: validCourseId,
            note_id: body.noteId,
            term,
          });
        }
      }
    }

    return jsonResponse({ ok: true, ...structured, provider: frProvider, cached: frCached });
  } catch (err) {
    if (err instanceof QuotaExceededError) return errorResponse('quota_exceeded', err.message, 429);
    console.error('[process-note]', err);
    return errorResponse('process_note_error', (err as Error).message || 'Erreur traitement note', 500);
  }
});
