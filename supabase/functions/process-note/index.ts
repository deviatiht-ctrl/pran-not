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

function buildFrenchPrompt(rawText: string): string {
  return `Tu es l'analyste académique d'élite de Pran Nòt, la plateforme d'étude des universités haïtiennes.
Le texte brut ci-dessous provient d'une transcription audio (ou de notes prises) en amphithéâtre, avec un professeur d'université en Haïti qui mélange naturellement français et créole haïtien.

MISSION : Transforme ce texte brut en un COURS UNIVERSITAIRE COMPLET, FIDÈLE ET EXHAUSTIF, rédigé EXCLUSIVEMENT EN FRANÇAIS ACADÉMIQUE soigné, sous forme de HTML propre.

RÈGLES ABSOLUES :

1. EXHAUSTIVITÉ TOTALE — RÈGLE NUMÉRO 1 :
   - Restitue TOUT le contenu du cours : chaque notion, chaque définition, chaque distinction, chaque exemple, chaque chiffre, chaque débat, chaque digression pédagogique.
   - INTERDICTION de résumer ou condenser le cours. Ta sortie doit être AU MOINS aussi riche en contenu que le texte brut — en général nettement plus longue, car tu clarifies, structures et reformules chaque passage.
   - Un étudiant qui n'était PAS en classe doit pouvoir réviser l'intégralité du cours pour son examen UNIQUEMENT avec ton document, sans rien manquer.
   - Si le texte brut est long, ta réponse doit être longue en conséquence. Ne produis JAMAIS un court résumé à la place du cours.

2. FIDÉLITÉ AU SENS DU PROFESSEUR :
   - Ne modifie JAMAIS le sens enseigné. Ne rajoute pas de notions que le professeur n'a pas abordées.
   - Conserve rigoureusement TOUS les noms propres (auteurs, philosophes, juristes, médecins, scientifiques, personnalités haïtiennes et internationales), TOUS les articles de loi, numéros de décrets, dates, formules, pourcentages et citations exactes.
   - Ne supprime JAMAIS un nom propre sous prétexte d'incertitude orthographique : restitue-le avec la forme académique la plus probable et intègre-le dans son contexte.

3. TRAITEMENT DU CRÉOLE ET DU CODE-SWITCHING :
   - Comprends parfaitement le créole haïtien parlé. Toute explication donnée en créole par le professeur doit être intégralement restituée en français académique — JAMAIS traitée comme du bruit.
   - Élimine uniquement le vrai bruit : tests de micro, bavardages hors-sujet sans lien avec le cours, répétitions de transcription ("euh", phrases dupliquées par la reconnaissance vocale).

4. STRUCTURE HTML OBLIGATOIRE (uniquement <h2>, <h3>, <p>, <ul>, <li>, <ol>, <strong>, <em>, <blockquote> — aucune autre balise, aucun texte avant ou après le HTML) :
   <h2>1. Introduction et contexte du cours</h2>
   <h2>2. Développement principal et notions clés</h2> — avec des <h3> par thème/étape du raisonnement, en suivant l'ordre réel du cours. Chaque notion importante : <ul><li><strong>Notion</strong> : explication complète avec les détails donnés par le professeur.</li></ul>
   <h2>3. Auteurs, textes et références cités par le professeur</h2> (même si la liste est courte, cite-les tous)
   <h2>4. Exemples pratiques et cas concrets</h2>
   <h2>5. Points essentiels à maîtriser pour l'examen</h2>
   Si une section est vide parce que le professeur n'a rien dit de correspondant, omets-la plutôt que d'inventer.

5. INTERDICTION des phrases de remplissage (« Dans ce cours, nous allons voir... », « Le professeur a expliqué que... » répété). Va droit au contenu. Mais n'économise JAMAIS la matière elle-même.

Texte brut du cours à traiter :
${rawText}`;
}

function buildCreolePrompt(frenchHtml: string): string {
  return `Ou se tradiktè pedagogik elit Pran Nòt, ki ekri yon vrè kreyòl ayisyen natif natal, limpid e natirèl (otograf ofisyèl).

MISSION : Tradui e adapte fichen kou fransè anba a AN KREYÒL AYISYEN KONPLÈ, san ou pa janm rezime, san ou pa janm sote okenn pati.

RÈG ABSOLI :
1. KONSEVATIVITYE TOTAL : chak seksyon, chak tit, chak paragraf, chak lis, chak non moun, chak atik lwa, chak chif, chak egzanp nan tèks fransè a DWE parèt nan vèsyon kreyòl la, ak menm nivo detay. Vèsyon kreyòl la dwe kontni MENM KANTITE ENFOMASYON ak vèsyon fransè a — pa pi kout.
2. 100% KREYÒL : pa kite okenn fraz fransè. Sèlman pwòp non moun, fòmil syantifik ak sitasyon legal ki rete menm jan an.
3. Kreyòl la dwe natirèl, kou l ap pale nan inivèsite ayisyen — pa yon tradiksyon mo pou mo ki sonnen enbesil.
4. Konsève EGZATEMAN menm estrikti HTML la (<h2>, <h3>, <p>, <ul>, <li>, <ol>, <strong>, <em>, <blockquote>), menm lòd seksyon yo.
5. Reponn SÈLMAN ak HTML la, san okenn tèks anvan ni apre.

Fichen fransè pou tradui :
${frenchHtml}`;
}

function buildMetaPrompt(rawText: string, coursesJson: string, highlightedTerms: string[]): string {
  return `Tu es l'analyste académique de Pran Nòt. À partir du texte brut du cours ci-dessous, produis les métadonnées pédagogiques en JSON.

RÈGLES :
- "title" et "title_ht" : titre thématique précis et académique de la séance — INTERDICTION STRICTE de retourner une date.
- "summary" (Français) : résumé académique dense en 2 à 3 paragraphes complets qui reprend les notions centrales du cours.
- "summary_ht" (Kreyòl) : REZIME KOUT, SENP E TRÈ FASIL POU KONPRANN (4 à 6 phrases courtes ou 2 petits paragraphes). Kreyòl natif natal, SANS balises HTML.
- "simple_explanation_fr" : explication simple étape par étape sans jargon, en français (SANS balises HTML).
- "simple_explanation_ht" : eksplikasyon senp, etap pa etap an Kreyòl Ayisyen natif natal (SAN baliz HTML, san okenn fraz fransè).
- "exam_qa" : 4 à 6 questions probables d'examen avec réponses modèles complètes ET les critères de notation / pièges à éviter.
- "questions_for_professor" : 3 à 5 questions intelligentes et polies à poser au professeur.
- "corrections" : erreurs probables de transcription corrigées (noms propres, termes techniques).
- "homework" : devoirs ou travaux explicitement mentionnés par le professeur (liste vide si aucun).
- "implied_points" : déductions implicites formulées sobrement.
- "takeaways" : 4 à 6 points clés indispensables pour l'examen.
- "keywords" : 4 à 8 mots-clés du cours.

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
Texte brut du cours :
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
      prompt: buildMetaPrompt(rawText, coursesJson, highlightedTerms),
      expectJson: true,
      maxTokens: 8192,
      cacheKeyPayload: { stage: 'meta', rawText, mode, language },
    }).then((metaOut) => {
      const rawMeta = Array.isArray(metaOut.result) ? metaOut.result[0] : metaOut.result;
      return (rawMeta && typeof rawMeta === 'object' ? rawMeta : {}) as Record<string, unknown>;
    }).catch((metaErr) => {
      console.warn('[process-note] metadata stage failed, degrading gracefully:', metaErr);
      return {} as Record<string, unknown>;
    });

    const frOut = await runAiTask(auth.admin, auth.user.id, auth.profile?.ai_daily_quota || 500, {
      ...baseParams,
      task: 'process_note',
      prompt: buildFrenchPrompt(rawText),
      expectJson: false,
      maxTokens: 16384,
      cacheKeyPayload: { stage: 'fr', rawText, mode, language },
    });
    const contentHtml = stripCodeFences(String((frOut.result as { text?: string })?.text || ''));
    if (contentHtml.replace(/<[^>]+>/g, ' ').trim().length < 120) {
      throw new Error('empty_french_content');
    }

    // ---------- Étape B : version créole intégrale ----------
    // Si elle échoue, on continue : le client sait produire un repli créole.
    let contentHtmlHt = '';
    try {
      const htOut = await runAiTask(auth.admin, auth.user.id, auth.profile?.ai_daily_quota || 500, {
        ...baseParams,
        task: 'process_note',
        prompt: buildCreolePrompt(contentHtml.slice(0, 60000)),
        expectJson: false,
        maxTokens: 16384,
        cacheKeyPayload: { stage: 'ht', srcHashLen: contentHtml.length, srcHead: contentHtml.slice(0, 4000), mode, language },
      });
      const htCandidate = stripCodeFences(String((htOut.result as { text?: string })?.text || ''));
      if (htCandidate.replace(/<[^>]+>/g, ' ').trim().length >= 120) {
        contentHtmlHt = htCandidate;
      }
    } catch (htErr) {
      console.warn('[process-note] creole stage failed, continuing without content_html_ht:', htErr);
    }

    // ---------- Étape C : métadonnées pédagogiques (lancée en parallèle de A) ----------
    const meta = await metaPromise;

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

    return jsonResponse({ ok: true, ...structured, provider: frOut.provider, cached: frOut.cached });
  } catch (err) {
    if (err instanceof QuotaExceededError) return errorResponse('quota_exceeded', err.message, 429);
    console.error('[process-note]', err);
    return errorResponse('process_note_error', (err as Error).message || 'Erreur traitement note', 500);
  }
});
