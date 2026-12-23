/* =====================================================================
   PRAN NÒT - universities.js
   Repertwa indicatif inivèsite ann Ayiti; DESRS 2023 via FNUIPH.
   ===================================================================== */
let cache = null;

const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '');

// FNUIPH relays the DESRS 2023 recognized higher-education list as indicative
// and evolving. Keep free entry available because new schools open/change names.
export const FALLBACK_UNIVERSITIES = [
  'Université d’État d’Haïti (UEH)', 'Université Adventiste d’Haïti (UNAH)', 'Université Américaine des Cayes (UAC)',
  'Université Américaine des Sciences Modernes d’Haïti (UNASMOH)', 'Université Autonome de Port-au-Prince (UNAP)',
  'Université Autonome Charlemagne Péralte (UNACP)', 'Université Bellevue (UNIBEL)', 'Université Caraïbe (UC)',
  'Université Chrétienne du Nord d’Haïti (UCNH)', 'Université Chrétienne de la Communauté de Caïman (UCCC)',
  'Université de la Concorde (CCHEC-CUMES)', 'Université de la Fondation Aristide (UFA)', 'Université de Port-au-Prince (UP)',
  'Université des Sciences Administratives et de la Santé (UNISAS)', 'Université d’Études Internationales (UDEI)',
  'Université Évangélique d’Haïti (UNEH)', 'Université Épiscopale d’Haïti (UNEPH)', 'Université GOC',
  'Université Intégrée de la Caraïbe (UNICA)', 'Université Jean-Price Mars (UJPM)', 'Université Lumière (UL)',
  'Université Libre d’Haïti (ULH)', 'Université Métropole d’Haïti (UMH)', 'Université Métropolitaine Anacaona (UMA)',
  'Université Notre Dame d’Haïti (UND’H)', 'Université Polyvalente d’Haïti (UPH)', 'Université Providence d’Haïti (UPROH)',
  'Université Quisqueya (UNIQ)', 'Université Roi Henry Christophe (URHC)', 'Université Ruben Leconte (URL)',
  'Université Saint-Gérard (USG)', 'Université Saint François d’Assise d’Haïti (USFAH)',
  'Université de l’Académie Haïtienne (UAH)', 'Université Fondwa (UNIF)', 'Université Ponds d’Espoir d’Haïti (UPOESAH)',
  'Université Joseph Lafortune (UJLF)', 'Université La Pléiade d’Haïti (UPLEH)', 'Université Royale d’Haïti (URH)',
  'Université Mont Everest d’Haïti (UNEDH)', 'Université Nouvelle Grande-Anse (UNOGA)',
  'Université Polytechnique Notre Dame du Rosaire (UPONDRO)', 'Université de Léogane (UNIVEL)',
  'Université Sainte Géneviève', 'Université Innovatrice d’Haïti (UNIH)',
  'Université Franco-Haïtienne du Cap-Haïtien (UFCH)', 'Université Nobel d’Haïti (UNH)', 'Université Valparaiso (UV)',
  'Université Chrétienne d’Haïti - Mission Évangélique des Gonaïves', 'Université de Jérémie (UJ)',
  'Université Atlantique d’Haïti (UNIVERSAH)', 'Université Chrétienne Renaissance du Centre d’Haïti (UCRECH)',
  'Université Moderne d’Haïti (UMDH)', 'Université Michel Nord Isaac', 'Université Nissage Saget (UNISSA)',
  'Université La Ferrière Joseph', 'Université de Pétion-Ville (UNP)', 'Université Indépendante de l’Artibonite (UIA)',
  'Université Les Encyclopédistes d’Haïti', 'Université de Bas Artibonite (UNIBA)', 'Université Soleil d’Haïti (USH)',
  'Université Azure (AU)', 'Université Internationale Burnett (BIU)', 'Université Spring Hill (SHU)',
  'Université André Laroche (UAL)', 'Université Anténor Firmin (UNAF)', 'Université Alexandre Dumas (UNAD)',
  'Université Espoir de Calvary Chapel (UECC)', 'Université Emmaüs', 'Université de Technologie d’Haïti (UNITECH)',
  'Université Edouard Genner', 'Université INUKA', 'Université Internationale d’Hispaniola (UNIDHI)',
  'Université Patronale d’Haïti (UNPH)', 'Université Internationale de la Caraïbe', 'Université Nelson Mandela (UNM)',
  'Université la Renaissance d’Haïti (URH)', 'Université Américaine des Sciences et du Développement International (UNASDI)',
  'Université Libre du Sud-Est', 'Université du SEED International Institute of Tropical Agriculture (USITA)',
  'Université du Grand Sud d’Haïti (UGSH)', 'Université de Technologies et Sciences (UTS)', 'Université Yahvé Nissi (UNYN)',
  'Université Publique du Nord au Cap-Haïtien (UPNCH)', 'Université Publique de l’Artibonite aux Gonaïves (UPAG)',
  'Université Publique du Sud aux Cayes (UPSAC)', 'Université Publique du Sud-Est à Jacmel (UPSEJ)',
  'Université Publique du Nord-Ouest à Port-de-Paix (UPNOPP)', 'Université Publique du Centre à Hinche et Mirebalais (UPCHM)',
  'Université Publique des Nippes (UPNIP)', 'Université Publique du Nord-Est (UPNE)',
  'Université Publique de la Grand-Anse (UPGA)', 'Université Publique du Bas Artibonite à Saint-Marc',
];

export async function loadUniversities() {
  if (cache) return cache;
  try {
    let { data, error } = await window.db.from('pran_not_universities')
      .select('id, short_name, name, city, aliases').eq('is_active', true).order('position');
    if (error) {
      // The picker only needs the identifier and name to save an existing choice.
      const basic = await window.db.from('pran_not_universities')
        .select('id, short_name, name').eq('is_active', true).order('position');
      data = basic.data;
      error = basic.error;
    }
    if (error) throw error;
    cache = data || [];
  } catch {
    cache = null;
  }
  return cache;
}

export function universityLabel(u) {
  const short = norm(u.short_name);
  const full = norm(u.name);
  return !short || full.startsWith(short) ? u.name : `${u.short_name} — ${u.name}`;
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
  if (!input) return list;
  const id = `${input.id || 'uni'}-list`;
  let dl = document.getElementById(id);
  if (!dl) {
    dl = document.createElement('datalist');
    dl.id = id;
    input.after(dl);
  }
  const known = list || [];
  const suggestions = [...known.map(universityLabel)];
  const knownNames = new Set(suggestions.map(norm));
  for (const name of FALLBACK_UNIVERSITIES) if (!knownNames.has(norm(name))) suggestions.push(name);
  dl.innerHTML = suggestions.map((name) => `<option value="${name.replace(/"/g, '&quot;')}"></option>`).join('');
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
