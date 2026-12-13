/* =====================================================================
   PRAN NÒT - network-common.js
   Eleman pataje pou rezo etidyan an : koulè fakilte, avata, kat etidyan.
   ===================================================================== */
import { initials } from './auth.js';
import { t, getLang, formatDate } from './i18n.js';
import { esc, icon } from './utils.js';

const FACULTY_HUES = {
  medecine: 350, droit: 222, sciences_eco: 152, sciences_info: 262, genie: 28, agronomie: 110,
  lettres: 300, education: 190, sciences_infirmieres: 330, pharmacie: 170, odontologie: 205, autre: 215,
};

export function hueFor(key = '') {
  if (FACULTY_HUES[key] !== undefined) return FACULTY_HUES[key];
  let h = 0;
  for (const ch of String(key)) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return h;
}

export function hueStyle(key) {
  return `--hue:${hueFor(key)};`;
}

export function facultyName(card) {
  if (!card) return '';
  return (getLang() === 'fr' ? card.faculty_fr || card.name_fr : card.faculty_ht || card.name_ht) || card.faculty_ht || card.name_ht || '';
}

export function personAvatar(p, size = '') {
  const name = p?.full_name || t('common.student');
  const inner = p?.avatar_url
    ? `<img src="${esc(p.avatar_url)}" alt="" loading="lazy" referrerpolicy="no-referrer">`
    : esc(initials(p?.full_name, ''));
  return `<span class="nw-avatar ${size}" style="${hueStyle(p?.faculty_id || p?.id || name)}" aria-hidden="true">${inner}</span>`;
}

export function groupKindIcon(g) {
  return ({
    faculty: g.faculty_icon || 'graduation-cap', university: 'landmark', unifac: 'school', direct: 'message-circle',
  })[g.kind] || 'users';
}

export function groupDisplayName(g) {
  if (!g) return '';
  if (g.kind === 'direct') return g.peer?.full_name || t('common.student');
  return (getLang() === 'fr' && g.name_fr) || g.name || '';
}

export function groupAvatar(g, size = '') {
  if (g?.kind === 'direct') return personAvatar(g.peer || {}, size);
  const key = g?.faculty_id || g?.university_id || g?.id || '';
  const label = (g?.name || '?').replace(/[^\p{L}\p{N} ]/gu, '').trim();
  const text = label.split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  const inner = g?.kind && g.kind !== 'custom' ? icon(groupKindIcon(g)) : esc(text || '?');
  return `<span class="nw-group-avatar ${size} is-${esc(g?.kind || 'custom')}" style="${hueStyle(key)}" aria-hidden="true">${inner}</span>`;
}

export function kindLabel(kind) {
  return t(`network.kind_${kind}`);
}

export function policyLabel(policy) {
  return t(`network.policy_${policy}`);
}

export function chipsFor(p) {
  const chips = [];
  const fac = facultyName(p);
  if (fac) chips.push(`<span class="nw-chip" style="${hueStyle(p.faculty_id)}">${icon(p.faculty_icon || 'graduation-cap')}<span>${esc(fac)}</span></span>`);
  if (p.university_short || p.university) {
    chips.push(`<span class="nw-chip nw-chip-plain" title="${esc(p.university || '')}">${icon('landmark')}<span>${esc(p.university_short || p.university)}</span></span>`);
  }
  if (p.level) chips.push(`<span class="nw-chip nw-chip-plain">${esc(p.level === 'master' ? 'Master' : p.level)}</span>`);
  return chips.join('');
}

export function shortTime(value) {
  if (!value) return '';
  const d = new Date(value);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  }
  const diffDays = (now - d) / 86400000;
  if (diffDays < 6) return d.toLocaleDateString('fr-FR', { weekday: 'short' });
  return formatDate(d, { day: 'numeric', month: 'short' });
}

export function rpcErrorMessage(err) {
  const msg = String(err?.message || '');
  const known = ['not_connected', 'message_rate_limit', 'request_rate_limit', 'account_banned', 'forbidden', 'not_found'];
  const k = known.find((x) => msg.includes(x));
  return k ? t(`network.err_${k}`) : null;
}

export function isMissingNetwork(err) {
  return ['42P01', 'PGRST205', 'PGRST202', '42883'].includes(err?.code);
}
