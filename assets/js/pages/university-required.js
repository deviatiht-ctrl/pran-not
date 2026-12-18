import '../supabase.js';
import { requireAuth, appUrl, updateProfile } from '../auth.js';
import { getLang } from '../i18n.js';
import { loadUniversities, matchUniversity, FALLBACK_UNIVERSITIES, universityLabel } from '../universities.js';
import { icons, setLoading } from '../utils.js';

const db = window.db;
const form = document.getElementById('uni-required-form');
const input = document.getElementById('required-university');
const button = document.getElementById('uni-required-submit');
const errorBox = document.getElementById('uni-required-error');
let userProfile = null;

const copy = {
  ht: {
    kicker: 'YON TI DÈNYE ETAP', title: 'Ki inivèsite ou ye?',
    description: 'Chwazi inivèsite ou pou n konekte w ak kominote etidyan li nan rezo a. N ap mande w sa yon sèl fwa.',
    label: 'Inivèsite / lekòl siperyè', placeholder: 'Chèche oswa ekri non inivèsite a',
    hint: 'Si w pa wè l nan lis la, ekri non konplè li. N ap ajoute l pou lòt etidyan ka jwenn li tou.',
    submit: 'Konfime inivèsite mwen', foot: 'Chwa w la ap konekte w ak lòt etidyan menm inivèsite a.',
    required: 'Ekri non inivèsite w la pou kontinye.',
    error: 'Nou pa t rive sove chwa a. Eseye chwazi yon non nan lis la oswa eseye ankò.',
  },
  fr: {
    kicker: 'UNE DERNIÈRE ÉTAPE', title: 'Quelle est votre université ?',
    description: 'Choisissez votre établissement pour rejoindre sa communauté étudiante. Nous ne vous le demanderons qu’une fois.',
    label: 'Université / établissement supérieur', placeholder: 'Recherchez ou saisissez le nom',
    hint: 'S’il n’apparaît pas dans la liste, saisissez son nom complet. Nous l’ajouterons pour les autres étudiants.',
    submit: 'Confirmer mon université', foot: 'Votre choix vous reliera aux étudiants du même établissement.',
    required: 'Saisissez le nom de votre université pour continuer.',
    error: 'Impossible d’enregistrer votre choix. Sélectionnez un établissement dans la liste ou réessayez.',
  },
};

function isPlaceholder(value) {
  const normalized = String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return !normalized || ['papresize', 'pasprecise', 'nonprecise', 'universitenonprecisee', 'inivesite', 'inivsite', 'universite', 'university', 'unknown', 'inconnue', 'none', 'autre', 'other', 'na', 'null', 'sansuniversite'].includes(normalized);
}

function showError(message) {
  errorBox.textContent = message;
  errorBox.hidden = false;
}

(async () => {
  const { profile } = await requireAuth({ requireUniversity: false });
  userProfile = profile;
  const lang = getLang() === 'fr' ? 'fr' : 'ht';
  const strings = copy[lang];
  document.documentElement.lang = lang;
  document.title = `${strings.title} — Pran Nòt`;
  document.getElementById('uni-required-kicker').textContent = strings.kicker;
  document.getElementById('uni-required-title').textContent = strings.title;
  document.getElementById('uni-required-description').textContent = strings.description;
  document.getElementById('uni-required-label').textContent = strings.label;
  document.getElementById('uni-required-hint').textContent = strings.hint;
  document.getElementById('uni-required-submit-label').textContent = strings.submit;
  document.getElementById('uni-required-footnote').textContent = strings.foot;
  input.placeholder = strings.placeholder;
  if (!isPlaceholder(profile?.university)) input.value = profile.university;

  let universities = null;
  const options = document.getElementById('uni-required-options');
  const count = document.getElementById('uni-required-count');
  const normalize = (value) => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  let search = '';
  const showAll = document.getElementById('uni-required-show-all');
  showAll.textContent = lang === 'fr' ? 'Tout afficher' : 'Montre tout';
  showAll.addEventListener('click', () => { search = ''; renderCatalog(); });
  function renderCatalog() {
    const known = universities || [];
    const names = known.map((entry) => ({ label: universityLabel(entry), value: entry.name }));
    for (const name of FALLBACK_UNIVERSITIES) {
      if (!matchUniversity(name, known) && !names.some((entry) => normalize(entry.value) === normalize(name))) {
        names.push({ label: name, value: name });
      }
    }
    const query = normalize(search);
    const filtered = names.filter((entry) => !query || normalize(entry.label).includes(query) || normalize(entry.value).includes(query));
    count.textContent = lang === 'fr' ? `${filtered.length} établissement(s)` : `${filtered.length} etablisman`;
    options.replaceChildren();
    for (const entry of filtered) {
      const item = document.createElement('li');
      const select = document.createElement('button');
      select.type = 'button';
      select.textContent = entry.label;
      select.setAttribute('aria-pressed', String(input.value === entry.value));
      select.addEventListener('click', () => {
        input.value = entry.value;
        for (const other of options.querySelectorAll('button')) other.setAttribute('aria-pressed', String(other === select));
      });
      item.append(select);
      options.append(item);
    }
  }
  renderCatalog();
  input.addEventListener('input', () => { search = input.value.trim(); renderCatalog(); });
  loadUniversities().then((list) => { universities = list; renderCatalog(); });
  icons();

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    errorBox.hidden = true;
    const name = input.value.trim();
    if (name.length < 3) { showError(strings.required); return; }

    setLoading(button, true);
    try {
      const { data, error } = await db.rpc('pran_not_choose_university', { p_name: name });
      let saved = Array.isArray(data) ? data[0] : data;
      if (error) {
        if (String(error.message || '').includes('choose_a_real_university')) throw error;
        // Existing catalog entries can also be saved through the profile flow.
        const known = matchUniversity(name, universities);
        if (!known) throw error;
        const profile = await updateProfile({ university: known.name, university_id: known.id });
        saved = { id: profile.university_id, name: profile.university };
      }
      if (!saved?.id) throw new Error('university_not_saved');

      try {
        const cached = JSON.parse(localStorage.getItem('prannot.profile') || '{}');
        localStorage.setItem('prannot.profile', JSON.stringify({
          ...cached, ...userProfile, university: saved.name, university_id: saved.id,
        }));
      } catch { /* profil re-lu sur la page suivante */ }

      const next = new URLSearchParams(location.search).get('next') || '/pages/dashboard.html';
      location.replace(next.startsWith('/') && !next.startsWith('//') ? appUrl(next) : appUrl('pages/dashboard.html'));
    } catch (err) {
      console.warn('[university-required] save failed', err);
      const message = String(err?.message || '').includes('choose_a_real_university')
        ? (lang === 'fr' ? 'Choisissez une université réelle dans la liste ou saisissez son nom complet.' : 'Chwazi yon vrè inivèsite nan lis la oswa ekri non konplè li.')
        : strings.error;
      showError(message);
      setLoading(button, false);
    }
  });
})().catch((err) => {
  console.error('[university-required] initialization failed', err);
  errorBox.textContent = getLang() === 'fr'
    ? 'Impossible de charger la liste. Vérifiez votre connexion et rechargez la page.'
    : 'Nou pa rive chaje lis la. Tcheke koneksyon an epi rechaje paj la.';
  errorBox.hidden = false;
});
