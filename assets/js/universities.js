/* =====================================================================
   PRAN NÒT - universities.js
   Lis ofisyèl inivèsite yo (sql/12_network.sql) pou chan "Inivèsite".
   ===================================================================== */
let cache = null;

const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '');

export async function loadUniversities() {
  if (cache) return cache;
  try {
    const { data, error } = await window.db.from('pran_not_universities')
      .select('id, short_name, name, city, aliases').eq('is_active', true).order('position');
    if (error) throw error;
    cache = data || [];
  } catch {
    cache = null;
  }
  return cache;
}

export function universityLabel(u) {
  return `${u.short_name} — ${u.name}`;
}

/** Retounen id inivèsite ki koresponn ak tèks la, oswa null. */
export function matchUniversity(text, list) {
  const n = norm(text);
  if (!n || !list) return null;
  const found = list.find((u) => [universityLabel(u), u.short_name, u.name].some((x) => norm(x) === n) || (u.aliases || []).includes(n));
  return found || null;
}

/** Ajoute yon datalist sou chan an. Retounen lis la (null si tab la poko egziste). */
export async function attachUniversityPicker(input) {
  const list = await loadUniversities();
  if (!input || !list?.length) return list;
  const id = `${input.id || 'uni'}-list`;
  let dl = document.getElementById(id);
  if (!dl) {
    dl = document.createElement('datalist');
    dl.id = id;
    input.after(dl);
  }
  dl.innerHTML = list.map((u) => `<option value="${universityLabel(u).replace(/"/g, '&quot;')}"></option>`).join('');
  input.setAttribute('list', id);
  input.setAttribute('autocomplete', 'off');
  return list;
}

/** Patch pwofil : tèks + university_id (sèlman si lis la disponib). */
export function universityPatch(text, list) {
  const value = String(text || '').trim();
  if (!list) return { university: value };
  const u = matchUniversity(value, list);
  return u ? { university: u.name, university_id: u.id } : { university: value, university_id: null };
}
