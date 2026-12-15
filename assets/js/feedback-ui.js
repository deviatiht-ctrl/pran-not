/* =====================================================================
   PRAN NÒT - feedback-ui.js
   Fenêtre popup partagée pour :
   - Demande d'avis & étoiles sur l'écran des étudiants (et aperçu admin)
   - Popup de message / mise à jour importante (display_mode = 'modal')
   ===================================================================== */
import { t } from './i18n.js';
import { esc, icon, icons, openModal, toast, setLoading, handleError } from './utils.js';

/**
 * Génère le HTML d'étoiles en lecture seule (1 à 5).
 * @param {number} rating
 */
export function renderStarsInline(rating) {
  const r = Math.max(0, Math.min(5, Math.round(Number(rating) || 0)));
  let html = '<span class="stars-inline" aria-label="' + r + '/5">';
  for (let i = 1; i <= 5; i++) {
    html += `<i data-lucide="star" class="${i <= r ? 'is-filled' : ''}" aria-hidden="true"></i>`;
  }
  html += '</span>';
  return html;
}

/**
 * Ouvre la fenêtre popup de notation par étoiles + avis pour les étudiants.
 * @param {{ campaign: object, db?: object, userId?: string, preview?: boolean, onSubmitted?: Function }} opts
 */
export function openFeedbackModal({ campaign, db = null, userId = null, preview = false, onSubmitted } = {}) {
  if (!campaign) return null;

  let selectedRating = 0;
  let selectedCategory = 'general';
  let submitted = false;

  const categories = [
    { id: 'general', label: t('feedback.cat_general') },
    { id: 'praise', label: t('feedback.cat_praise') },
    { id: 'feature', label: t('feedback.cat_feature') },
    { id: 'bug', label: t('feedback.cat_bug') },
  ];

  const m = openModal({
    title: t('feedback.popup_eyebrow'),
    body: `
      <div class="fb-popup-hero">
        <div class="fb-popup-icon">${icon('sparkles')}</div>
        <h3 style="margin:0;font-size:var(--fs-lg);color:var(--c-navy);">${esc(campaign.title || '')}</h3>
        ${campaign.prompt_text ? `<p class="muted text-sm mb-0">${esc(campaign.prompt_text)}</p>` : ''}
      </div>

      <div class="text-center text-sm" style="font-weight:600;color:var(--c-navy);">${esc(t('feedback.rate_label'))}</div>
      <div class="star-rating-row" id="fb-star-row" role="radiogroup" aria-label="${esc(t('feedback.rate_label'))}">
        ${[1, 2, 3, 4, 5].map((n) => `
          <button type="button" class="star-btn" data-star="${n}" role="radio" aria-checked="false" aria-label="${n} / 5">
            ${icon('star')}
          </button>`).join('')}
      </div>
      <div class="star-rating-caption" id="fb-star-caption"></div>

      <div class="fb-cat-chips" id="fb-cat-row">
        ${categories.map((c) => `
          <button type="button" class="fb-chip ${c.id === 'general' ? 'is-selected' : ''}" data-cat="${c.id}">
            ${esc(c.label)}
          </button>`).join('')}
      </div>

      ${campaign.allow_comment !== false ? `
        <div class="field">
          <label for="fb-comment-input">${esc(t('feedback.comment_label'))}</label>
          <textarea class="textarea" id="fb-comment-input" rows="3" maxlength="1000" placeholder="${esc(t('feedback.comment_ph'))}"></textarea>
        </div>
      ` : ''}
    `,
    footer: `
      <button type="button" class="btn btn-secondary" id="fb-later-btn">${esc(t('feedback.later'))}</button>
      <button type="button" class="btn btn-primary" id="fb-submit-btn">
        ${icon('send')}<span>${esc(t('feedback.submit'))}</span>
      </button>
    `,
    onClose: () => {
      if (!preview && !submitted && campaign.id) {
        try { sessionStorage.setItem(`prannot.fb_later_${campaign.id}`, '1'); } catch { /* ignore */ }
      }
    },
  });

  const starBtns = Array.from(m.el.querySelectorAll('.star-btn'));
  const captionEl = m.el.querySelector('#fb-star-caption');

  const paintStars = (val) => {
    starBtns.forEach((btn) => {
      const n = Number(btn.dataset.star);
      btn.classList.toggle('is-active', n <= val);
      btn.setAttribute('aria-checked', n === selectedRating ? 'true' : 'false');
    });
    captionEl.textContent = val > 0 ? t(`feedback.star_${val}`) : '';
  };

  starBtns.forEach((btn) => {
    const n = Number(btn.dataset.star);
    btn.addEventListener('mouseenter', () => paintStars(n));
    btn.addEventListener('mouseleave', () => paintStars(selectedRating));
    btn.addEventListener('click', () => {
      selectedRating = n;
      paintStars(selectedRating);
    });
  });

  m.el.querySelectorAll('.fb-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      selectedCategory = chip.dataset.cat;
      m.el.querySelectorAll('.fb-chip').forEach((c) => c.classList.toggle('is-selected', c === chip));
    });
  });

  m.el.querySelector('#fb-later-btn')?.addEventListener('click', () => {
    m.close();
  });

  m.el.querySelector('#fb-submit-btn')?.addEventListener('click', async () => {
    if (!selectedRating) {
      toast(t('feedback.select_stars'), 'warning');
      return;
    }
    const comment = m.el.querySelector('#fb-comment-input')?.value.trim() || null;

    if (preview) {
      submitted = true;
      toast(`${t('feedback.thanks')} (${selectedRating}/5)`, 'success');
      m.close();
      return;
    }

    const btn = m.el.querySelector('#fb-submit-btn');
    setLoading(btn, true);
    try {
      const { error } = await db.from('pran_not_feedback').insert({
        campaign_id: campaign.id,
        kind: 'review',
        rating: selectedRating,
        category: selectedCategory === 'bug' ? 'bug' : 'general',
        message: comment || `Nòt etwal: ${selectedRating}/5.`,
      });
      if (error && error.code !== '23505') throw error;
      submitted = true;
      try { localStorage.setItem(`prannot.fb_done_${campaign.id}`, '1'); } catch { /* ignore */ }
      toast(t('feedback.thanks'), 'success');
      m.close();
      onSubmitted?.();
    } catch (err) {
      handleError(err);
    } finally {
      setLoading(btn, false);
    }
  });

  icons(m.el);
  return m;
}

/**
 * Ouvre la fenêtre popup pour un message / mise à jour importante (display_mode = 'modal').
 * @param {object} ann
 * @param {{ preview?: boolean }} opts
 */
export function openUpdatePopupModal(ann, { preview = false } = {}) {
  if (!ann) return null;
  const levelClass = ann.level === 'warning' ? 'is-warning' : ann.level === 'success' ? 'is-success' : 'is-info';
  const ic = ann.level === 'warning' ? 'alert-triangle' : ann.level === 'success' ? 'sparkles' : 'megaphone';

  const markSeen = () => {
    if (!preview && ann.id) {
      try { localStorage.setItem(`prannot.ann_seen_${ann.id}`, '1'); } catch { /* ignore */ }
    }
  };

  const m = openModal({
    title: t('feedback.update_eyebrow'),
    body: `
      <div class="update-popup-hero ${levelClass}">
        <div class="fb-popup-icon" style="width:42px;height:42px;">${icon(ic)}</div>
        <div class="flex-1">
          <h3 style="margin:0;font-size:var(--fs-md);color:var(--c-navy);">${esc(ann.title)}</h3>
        </div>
      </div>
      <div class="text-sm" style="white-space:pre-line;line-height:1.65;">${esc(ann.body)}</div>
    `,
    footer: `
      <button type="button" class="btn btn-primary" id="upd-ack-btn">
        ${icon('check')}<span>${esc(t('feedback.update_ack'))}</span>
      </button>
    `,
    onClose: markSeen,
  });

  m.el.querySelector('#upd-ack-btn')?.addEventListener('click', () => {
    markSeen();
    m.close();
  });

  icons(m.el);
  return m;
}
