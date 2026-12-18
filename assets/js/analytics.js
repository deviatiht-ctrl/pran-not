/* =====================================================================
   PRAN NÒT - analytics.js
   Suivi léger et confidentiel des visites, sources et clics sur les liens.
   Silencieux hors-ligne ou si la table SQL 10_site_visits n'est pas encore créée.
   ===================================================================== */

const VISITOR_KEY = 'prannot.visitor_id';
const SESSION_KEY = 'prannot.session_id';
const VIEW_DEDUP_MS = 5 * 60 * 1000;

let initialized = false;

function randomId(prefix) {
  try {
    if (crypto?.randomUUID) return `${prefix}_${crypto.randomUUID()}`;
  } catch { /* ignore */ }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function getVisitorId() {
  try {
    let id = localStorage.getItem(VISITOR_KEY);
    if (!id) {
      id = randomId('v');
      localStorage.setItem(VISITOR_KEY, id);
    }
    return id;
  } catch {
    return randomId('v');
  }
}

function getSessionId() {
  try {
    let id = sessionStorage.getItem(SESSION_KEY);
    if (!id) {
      id = randomId('s');
      sessionStorage.setItem(SESSION_KEY, id);
    }
    return id;
  } catch {
    return randomId('s');
  }
}

function detectDeviceType() {
  const w = window.innerWidth || screen.width || 1024;
  if (w <= 768) return 'mobile';
  if (w <= 1024) return 'tablet';
  return 'desktop';
}

function getTrafficSource() {
  try {
    const params = new URLSearchParams(window.location.search);
    const utm = params.get('utm_source') || params.get('ref') || params.get('src');
    if (utm) return utm.trim().slice(0, 80);
    if (document.referrer) {
      const refUrl = new URL(document.referrer);
      if (refUrl.hostname && refUrl.hostname !== window.location.hostname) {
        return refUrl.hostname.replace(/^www\./, '').slice(0, 80);
      }
    }
  } catch { /* ignore */ }
  return 'Direct';
}

function normalizePath() {
  let p = window.location.pathname || '/';
  if (p === '/index.html') p = '/';
  return p.slice(0, 140);
}

async function getCurrentUserId() {
  try {
    const { data } = await window.db?.auth?.getSession();
    return data?.session?.user?.id || null;
  } catch {
    return null;
  }
}

export async function trackEvent(eventType, { targetLabel = null, pagePath = null, userId: knownUserId = null } = {}) {
  if (!navigator.onLine || !window.db) return false;
  try {
    const visitorId = getVisitorId();
    const sessionId = getSessionId();
    const userId = knownUserId || await getCurrentUserId();
    const lang = localStorage.getItem('prannot.lang') || document.documentElement.lang || 'ht';
    const { error } = await window.db.from('pran_not_site_visits').insert({
      visitor_id: visitorId,
      session_id: sessionId,
      user_id: userId,
      event_type: eventType,
      page_path: pagePath || normalizePath(),
      referrer: getTrafficSource(),
      target_label: targetLabel ? String(targetLabel).slice(0, 120) : null,
      device_type: detectDeviceType(),
      lang: lang === 'fr' ? 'fr' : 'ht',
    });
    return !error;
  } catch {
    // Silencieux si hors-ligne ou table non déployée
    return false;
  }
}

const haitiDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Port-au-Prince', year: 'numeric', month: '2-digit', day: '2-digit',
});

export function activityDay(value = new Date()) {
  const parts = Object.fromEntries(haitiDateFormatter.formatToParts(new Date(value))
    .filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/** Record one app visit per account and Haiti calendar day on this device. */
export async function trackDailyActivity(userId) {
  if (!userId || !navigator.onLine || location.pathname.includes('/pages/admin/')) return;
  const key = `prannot.activity.${userId}`;
  const day = activityDay();
  try {
    if (localStorage.getItem(key) === day) return;
    if (await trackEvent('app_activity', { userId })) localStorage.setItem(key, day);
  } catch { /* Storage may be unavailable. */ }
}

export function initSiteAnalytics() {
  if (initialized) return;
  initialized = true;

  const path = normalizePath();
  // Ne pas compter les pages d'administration dans le trafic public
  if (!path.includes('/pages/admin/')) {
    const dedupKey = `prannot.pv.${path}`;
    const lastTs = Number(sessionStorage.getItem(dedupKey) || 0);
    if (Date.now() - lastTs > VIEW_DEDUP_MS) {
      try { sessionStorage.setItem(dedupKey, String(Date.now())); } catch { /* ignore */ }
      trackEvent('page_view', { pagePath: path });
    }
  }

  document.addEventListener('click', (e) => {
    const el = e.target?.closest?.('a[href], button[data-track], #hero-start-btn, #hero-install-btn');
    if (!el) return;
    const explicit = el.dataset?.track;
    const isPublicPage = path === '/' || path.endsWith('/login.html') || path.endsWith('/onboarding.html');
    if (!explicit && !isPublicPage) return;

    const label = explicit
      || el.id
      || el.getAttribute('href')
      || el.textContent?.trim()?.slice(0, 60)
      || 'link';
    trackEvent('link_click', { targetLabel: label, pagePath: path });
  }, { passive: true });
}
