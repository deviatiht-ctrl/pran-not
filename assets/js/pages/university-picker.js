import '../supabase.js';
import { requireAuth, appUrl } from '../auth.js';
import { getLang } from '../i18n.js';
import { loadUniversities, matchUniversity, FALLBACK_UNIVERSITIES, universityLabel } from '../universities.js';
import { setLoading } from '../utils.js';

const form = document.getElementById('uni-required-form');
const value = document.getElementById('required-university');
const search = document.getElementById('university-search');
const options = document.getElementById('uni-required-options');
const count = document.getElementById('uni-required-count');
const selection = document.getElementById('uni-selection');
const add = document.getElementById('uni-add');
const button = document.getElementById('uni-required-submit');
const errorBox = document.getElementById('uni-required-error');
const normalize = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const canonical = (s) => normalize(String(s || '').replace(/\s*\([^()]{1,40}\)\s*$/, ''));
const isPlaceholder = (s) => !normalize(s) || ['pa presize', 'pas precise', 'non precise', 'universite', 'inivsite', 'inivesite', 'unknown', 'none', 'autre', 'other', 'na', 'null', 'sans universite'].includes(normalize(s));
const copies = { fr: {
  step: 'DERNIÈRE ÉTAPE', title: 'Quelle est votre université ?',
  description: 'Retrouvez les étudiants de votre établissement dans la communauté Pran Nòt.',
  foot: 'Un seul choix pour votre compte', label: 'Rechercher une université',
  placeholder: 'Tapez le nom ou le sigle', all: 'Tout afficher',
  hint: 'Votre établissement manque ? Saisissez son nom complet pour l’ajouter.',
  submit: 'Confirmer mon université', empty: 'Aucun établissement sélectionné',
  chosen: 'Sélection', add: 'Utiliser ce nom', error: 'Impossible d’enregistrer votre choix. Réessayez.',
  invalid: 'Choisissez un établissement réel ou saisissez son nom complet.',
  count: (n) => `${n} établissement(s)`,
}, ht: {
  step: 'DÈNYE ETAP', title: 'Ki inivèsite ou ye?',
  description: 'Jwenn etidyan menm inivèsite avè w nan kominote Pran Nòt la.',
  foot: 'Yon sèl chwa pou kont ou', label: 'Chèche yon inivèsite',
  placeholder: 'Tape non oswa sig inivèsite a', all: 'Montre tout',
  hint: 'Ou pa wè lekòl ou a? Ekri non konplè li pou ajoute l.',
  submit: 'Konfime inivèsite mwen', empty: 'Ou poko chwazi yon etablisman',
  chosen: 'Chwa ou', add: 'Sèvi ak non sa a', error: 'Nou pa rive sove chwa a. Eseye ankò.',
  invalid: 'Chwazi yon vrè etablisman oswa ekri non konplè li.',
  count: (n) => `${n} etablisman`,
} };
let copy = copies.ht;

let universities = null;
let userProfile = null;
let entries = [];
let selectedUniversity = null;

function resolveUniversity(name, list = universities) {
  if (!Array.isArray(list)) return null;
  return matchUniversity(name, list) || list.find((u) =>
    canonical(u.name) === canonical(name) ||
    (u.short_name && normalize(u.short_name) === normalize(name))
  ) || null;
}

async function persistUniversityChoice(name, known, userId) {
  // A locally cached profile can exist before its database row has been created.
  const ensured = await window.db.rpc('pran_not_ensure_profile');
  const choice = await window.db.rpc('pran_not_choose_university', { p_name: known?.name || name });
  const saved = Array.isArray(choice.data) ? choice.data[0] : choice.data;
  if (!choice.error && saved?.id && saved?.name) return saved;

  // Existing catalogue entries can also be saved directly. Request an array
  // so an absent profile does not produce the single-row PGRST116 error.
  if (known?.id && userId) {
    const { data, error } = await window.db.from('pran_not_profiles')
      .update({ university: known.name, university_id: known.id })
      .eq('id', userId).select('id, university, university_id');
    const row = Array.isArray(data) ? data[0] : data;
    if (!error && row?.university_id === known.id) {
      return { id: row.university_id, name: row.university };
    }
    if (error && !choice.error) throw error;
  }
  const error = new Error('university_save_failed');
  error.code = choice.error?.code || ensured.error?.code || 'PROFILE_NOT_FOUND';
  throw error;
}

function updateSelection(name, university = null) {
  selectedUniversity = university || resolveUniversity(name);
  value.value = name;
  selection.textContent = name ? `${copy.chosen} · ${name}` : copy.empty;
  button.disabled = !name;
  errorBox.hidden = true;
  for (const item of options.querySelectorAll('button')) {
    item.setAttribute('aria-pressed', String(item.dataset.name === name));
  }
}

function buildEntries() {
  const known = universities || [];
  const result = [];
  const seen = new Set();
  for (const u of known) {
    const key = canonical(u.name);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ name: u.name, short: u.short_name, label: universityLabel(u), university: u });
  }
  for (const name of FALLBACK_UNIVERSITIES) {
    const key = canonical(name);
    if (seen.has(key) || matchUniversity(name, known)) continue;
    seen.add(key);
    const short = name.match(/\(([^()]+)\)\s*$/)?.[1] || '';
    result.push({ name, short, label: name });
  }
  entries = result;
}

function renderCatalog() {
  buildEntries();
  const query = normalize(search.value);
  const filtered = entries.filter((entry) => !query || normalize(`${entry.label} ${entry.name}`).includes(query));
  count.textContent = copy.count(filtered.length);
  options.replaceChildren();
  for (const entry of filtered) {
    const row = document.createElement('li');
    const pick = document.createElement('button');
    pick.type = 'button';
    pick.dataset.name = entry.name;
    pick.setAttribute('aria-pressed', String(value.value === entry.name));
    const mark = document.createElement('span');
    mark.className = 'uni-option-mark';
    mark.setAttribute('aria-hidden', 'true');
    mark.textContent = (entry.short || 'UNI').slice(0, 4).toUpperCase();
    const name = document.createElement('span');
    name.className = 'uni-option-name';
    name.textContent = entry.name;
    const radio = document.createElement('span');
    radio.className = 'uni-option-radio';
    radio.setAttribute('aria-hidden', 'true');
    pick.append(mark, name, radio);
    pick.addEventListener('click', () => updateSelection(entry.name, entry.university));
    row.append(pick);
    options.append(row);
  }
  const typed = search.value.trim();
  add.hidden = typed.length < 3 || entries.some((entry) => canonical(entry.name) === canonical(typed));
  add.textContent = `${copy.add} · ${typed}`;
}

(async () => {
  const lang = getLang() === 'fr' ? 'fr' : 'ht';
  copy = copies[lang];
  document.documentElement.lang = lang;
  document.title = `${copy.title} — Pran Nòt`;
  for (const [id, text] of Object.entries({
    'uni-required-kicker': copy.step, 'uni-required-title': copy.title,
    'uni-required-description': copy.description, 'uni-intro-foot': copy.foot,
    'uni-required-label': copy.label, 'uni-required-hint': copy.hint,
    'uni-required-submit-label': copy.submit, 'uni-required-show-all': copy.all,
  })) document.getElementById(id).textContent = text;
  search.placeholder = copy.placeholder;
  renderCatalog();
  updateSelection('');
  search.addEventListener('input', renderCatalog);
  document.getElementById('uni-required-show-all').addEventListener('click', () => {
    search.value = '';
    renderCatalog();
  });
  add.addEventListener('click', () => {
    const name = search.value.trim();
    if (!isPlaceholder(name)) updateSelection(name);
    else showError(copy.invalid);
  });
  loadUniversities().then((list) => {
    universities = list;
    const match = resolveUniversity(value.value, list);
    if (match) updateSelection(match.name, match);
    renderCatalog();
  });
  let currentUserId = null;
  const sessionReady = requireAuth({ requireUniversity: false }).then(({ user, profile }) => {
    currentUserId = user?.id;
    userProfile = profile;
    if (!value.value && !isPlaceholder(profile?.university)) updateSelection(profile.university);
    return true;
  }).catch(() => false);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const name = value.value.trim();
    if (name.length < 3 || isPlaceholder(name)) { showError(copy.invalid); return; }
    setLoading(button, true);
    try {
      if (!await sessionReady) {
        const error = new Error('session_unavailable');
        error.code = 'SESSION';
        throw error;
      }
      let known = selectedUniversity || resolveUniversity(name);
      if (!known && !universities) {
        universities = await loadUniversities();
        known = resolveUniversity(name);
      }
      const saved = await persistUniversityChoice(name, known, currentUserId);
      if (!saved?.id) throw new Error('university_not_saved');
      try {
        const cached = JSON.parse(localStorage.getItem('prannot.profile') || '{}');
        localStorage.setItem('prannot.profile', JSON.stringify({
          ...cached, ...userProfile, university: saved.name, university_id: saved.id,
        }));
      } catch { /* Profil la ap relè sou paj ki vin apre a. */ }
      const next = new URLSearchParams(location.search).get('next') || '/pages/dashboard.html';
      location.replace(next.startsWith('/') && !next.startsWith('//') ? appUrl(next) : appUrl('pages/dashboard.html'));
    } catch (error) {
      const code = String(error?.code || (!navigator.onLine ? 'OFFLINE' : 'SAVE')).replace(/[^a-z0-9]/gi, '').slice(0, 20);
      showError(copy.error + (code ? (lang === 'fr' ? ` Référence ${code}.` : ` Kòd ${code}.`) : ''));
      setLoading(button, false);
    }
  });
})().catch(() => showError(copy.error));

function showError(message) {
  errorBox.textContent = message;
  errorBox.hidden = false;
}
