// Edge Function : ai-gateway
// Route générique : reçoit { task, faculty, level, language, payload }
import { handleOptions, jsonResponse, errorResponse } from '../_shared/cors.ts';
import { authenticateUser } from '../_shared/supabase.ts';
import { QuotaExceededError, runAiTask } from '../_shared/ai.ts';

Deno.serve(async (req) => {
  const opt = handleOptions(req);
  if (opt) return opt;

  try {
    const auth = await authenticateUser(req);
    if ('error' in auth) return errorResponse(auth.error, 'Non authentifié', auth.status);

    const body = await req.json();
    const task = String(body.task || '').trim();
    if (!task) return errorResponse('invalid_input', 'Tâche manquante.', 400);

    const faculty = body.faculty || auth.profile?.faculty_id || 'autre';
    const level = body.level || auth.profile?.level || 'L1';
    const language = body.language || auth.profile?.language || 'ht';
    const payload = body.payload || {};

    let prompt = '';
    let expectJson = false;

    if (task === 'grade_answer') {
      expectJson = true;
      prompt = `Corrige la réponse de l'étudiant et retourne STRICTEMENT ce JSON :
{ "points": number (entre 0 et ${Number(payload.maxPoints || 2)}), "correct": boolean, "feedback": "explication claire et bienveillante" }

Question : ${payload.question || ''}
Réponse attendue : ${payload.expectedAnswer || ''}
Réponse de l'étudiant : ${payload.studentAnswer || '(vide)'}
Barème max : ${Number(payload.maxPoints || 2)}`;
    } else if (task === 'correct_text') {
      expectJson = false;
      const isHt = language === 'ht';
      prompt = `Tu es le correcteur et clarificateur académique en temps réel de Pran Nòt en Haïti.
Le texte brut ci-dessous provient d'une prise de notes rapide ou d'une transcription audio en amphithéâtre (créole haïtien et/ou français). Il peut comporter des mots coupés, des contresens phonétiques, des répétitions orales ou des phrases incomplètes.

TA MISSION :
1. Analyse l'INTÉGRALITÉ du texte brut ci-dessous du début à la fin sans rien omettre.
2. Rétablis la fluidité, la ponctuation, la syntaxe, la cohérence et le sens logique de chaque phrase.
3. Corrige les fautes de frappe et les transcriptions phonétiques erronées en restituant les termes techniques exacts (droit, philosophie, médecine, sciences, économie, ingénierie).
4. Préserve scrupuleusement 100% des faits, noms de personnes (auteurs, philosophes, juristes), dates, lois et concepts mentionnés.
5. Reste fidèle aux paroles originales sans faire de résumé abstrait : restitue le texte complet clarifié, fluide et lisible.
6. Rédige le résultat en ${isHt ? 'Kreyòl Ayisyen klè' : 'Français soigné et clair'}.
7. Renvoie UNIQUEMENT le texte corrigé, sans introduction ni commentaire.

Texte brut :
${String(payload.rawText || '').slice(0, 20000)}`;
    } else if (task === 'explain') {
      expectJson = false;
      const modeHint = payload.mode === 'child'
        ? 'Explique comme à un enfant de 10 ans.'
        : payload.mode === 'haiti'
          ? 'Illustre avec un exemple concret tiré de la vie quotidienne en Haïti.'
          : 'Explique simplement, étape par étape, sans jargon inutile.';
      prompt = `${modeHint}\n\nContenu à expliquer :\n${String(payload.text || '').slice(0, 12000)}`;
    } else {
      expectJson = Boolean(body.expectJson);
      prompt = typeof payload === 'string' ? payload : JSON.stringify(payload);
    }

    const out = await runAiTask(auth.admin, auth.user.id, auth.profile?.ai_daily_quota || 500, {
      task,
      faculty,
      level,
      language,
      prompt,
      expectJson,
      maxTokens: task === 'correct_text' ? 6144 : undefined,
      cacheKeyPayload: payload,
      imagesBase64: Array.isArray(body.imagesBase64) ? body.imagesBase64 : undefined,
    });

    return jsonResponse({ ...out, ok: true });
  } catch (err) {
    if (err instanceof QuotaExceededError) {
      return errorResponse('quota_exceeded', err.message, 429);
    }
    console.error('[ai-gateway]', err);
    return errorResponse('ai_error', (err as Error).message || 'Erreur IA', 500);
  }
});
