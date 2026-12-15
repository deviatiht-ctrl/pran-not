import '../supabase.js';
import { getLang } from '../i18n.js';
import { esc, icon, icons, openModal, toast, handleError, setLoading } from '../utils.js';

const db = window.db;
const tr = (ht, fr) => getLang() === 'fr' ? fr : ht;
let campaigns = [];
let activeCampaign = null;

function installPanel() {
  if (document.getElementById('fb-campaign-control')) return;
  const panel = document.createElement('section');
  panel.id = 'fb-campaign-control';
  panel.className = 'card mb-6';
  panel.innerHTML = `<div class="row-between" style="flex-wrap:wrap;gap:12px;">
    <div><h2 class="card-title">${esc(tr('Mande etidyan yo bay avis', 'Demander un avis aux étudiants'))}</h2><p class="text-sm muted mb-0" id="fb-campaign-summary">${esc(tr('Ap chaje kanpay la…', 'Chargement de la campagne…'))}</p></div>
    <div class="row-wrap"><button type="button" class="btn btn-secondary" id="fb-campaign-create">${icon('plus')}<span>${esc(tr('Nouvo kanpay', 'Nouvelle campagne'))}</span></button><button type="button" class="btn btn-secondary" id="fb-message-create">${icon('megaphone')}<span>${esc(tr('Nouvo mesaj', 'Nouveau message'))}</span></button><button type="button" class="btn btn-primary" id="fb-campaign-toggle">${esc(tr('Aktive', 'Activer'))}</button></div>
  </div><div class="text-xs muted mt-3" id="fb-campaign-list"></div>`;
  const anchor = document.getElementById('fb-kpis');
  anchor?.before(panel);
  icons(panel);
  panel.querySelector('#fb-campaign-toggle')?.addEventListener('click', toggleCampaign);
  panel.querySelector('#fb-campaign-create')?.addEventListener('click', createCampaign);
  panel.querySelector('#fb-message-create')?.addEventListener('click', createMessage);
}

async function refreshCampaigns() {
  const summary = document.getElementById('fb-campaign-summary');
  try {
    const { data, error } = await db.from('pran_not_feedback_campaigns').select('*').order('created_at', { ascending: false });
    if (error) throw error;
    campaigns = data || [];
    activeCampaign = campaigns.find((c) => c.active) || null;
    let replies = 0;
    if (activeCampaign) {
      const { count, error: countError } = await db.from('pran_not_feedback').select('id', { count: 'exact', head: true }).eq('campaign_id', activeCampaign.id);
      if (countError) throw countError;
      replies = count || 0;
    }
    const { count: totalStudents } = await db.from('pran_not_profiles').select('id', { count: 'exact', head: true }).eq('onboarded', true);
    if (summary) summary.textContent = activeCampaign
      ? `${activeCampaign.title} · ${replies} / ${totalStudents ?? '—'} ${tr('repons', 'réponses')}`
      : tr('Pa gen demann avi aktif kounye a.', 'Aucune demande d’avis active.');
    const toggle = document.getElementById('fb-campaign-toggle');
    if (toggle) toggle.textContent = activeCampaign ? tr('Dezaktive demann nan', 'Désactiver la demande') : tr('Mande tout etidyan bay avis', 'Demander un avis à tous les étudiants');
    const list = document.getElementById('fb-campaign-list');
    if (list) list.textContent = campaigns.length ? `${tr('Kanpay:', 'Campagnes :')} ${campaigns.map((c) => `${c.title}${c.active ? ` (${tr('aktif', 'active')})` : ''}`).join(' · ')}` : tr('Pa gen kanpay anrejistre.', 'Aucune campagne enregistrée.');
  } catch (err) {
    if (summary) summary.textContent = handleError(err);
  }
}

async function toggleCampaign(e) {
  const btn = e.currentTarget;
  setLoading(btn, true);
  try {
    if (activeCampaign) {
      const { error } = await db.from('pran_not_feedback_campaigns').update({ active: false }).eq('active', true);
      if (error) throw error;
    } else {
      const campaign = campaigns[0];
      if (!campaign) { createCampaign(true); return; }
      const { error: offError } = await db.from('pran_not_feedback_campaigns').update({ active: false }).eq('active', true);
      if (offError) throw offError;
      const { error } = await db.from('pran_not_feedback_campaigns').update({ active: true }).eq('id', campaign.id);
      if (error) throw error;
    }
    await refreshCampaigns();
  } catch (err) { toast(handleError(err), 'error'); }
  finally { setLoading(btn, false); }
}

function createCampaign(activateNow = false) {
  const m = openModal({
    title: tr('Kreye yon kanpay avis', 'Créer une campagne d’avis'),
    body: `<div class="field"><label for="fb-campaign-title">${esc(tr('Tit', 'Titre'))}</label><input class="input" id="fb-campaign-title" maxlength="120" value="${esc(tr('Kijan ou jwenn Pran Nòt ?', 'Que pensez-vous de Pran Nòt ?'))}"></div><div class="field"><label for="fb-campaign-prompt">${esc(tr('Mesaj pou etidyan yo', 'Message aux étudiants'))}</label><textarea class="textarea" id="fb-campaign-prompt" rows="3">${esc(tr('Bay yon nòt ak etwal epi pataje opinyon ou pou ede nou amelyore eksperyans etid la.', 'Donnez une note et partagez votre avis pour nous aider à améliorer votre expérience d’étude.'))}</textarea></div><label class="row text-sm"><input type="checkbox" id="fb-campaign-comments" checked> ${esc(tr('Pèmèt kòmantè', 'Autoriser les commentaires'))}</label>`,
    footer: `<button type="button" class="btn btn-secondary" data-close>${esc(tr('Fèmen', 'Fermer'))}</button><button type="button" class="btn btn-primary" id="fb-campaign-save">${esc(tr('Kreye kanpay', 'Créer la campagne'))}</button>`,
  });
  m.el.querySelector('[data-close]')?.addEventListener('click', () => m.close());
  m.el.querySelector('#fb-campaign-save')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget; setLoading(btn, true);
    try {
      if (activateNow) {
        const { error } = await db.from('pran_not_feedback_campaigns').update({ active: false }).eq('active', true);
        if (error) throw error;
      }
      const { error } = await db.from('pran_not_feedback_campaigns').insert({
        title: m.el.querySelector('#fb-campaign-title').value.trim(),
        prompt_text: m.el.querySelector('#fb-campaign-prompt').value.trim(),
        allow_comment: m.el.querySelector('#fb-campaign-comments').checked,
        active: Boolean(activateNow),
      });
      if (error) throw error;
      m.close(); await refreshCampaigns();
    } catch (err) { toast(handleError(err), 'error'); }
    finally { setLoading(btn, false); }
  });
}

function createMessage() {
  const m = openModal({
    title: tr('Pibliye yon mesaj', 'Publier un message'),
    body: `<div class="field"><label for="fb-message-title">${esc(tr('Tit', 'Titre'))}</label><input class="input" id="fb-message-title" maxlength="120"></div><div class="field"><label for="fb-message-body">${esc(tr('Mesaj', 'Message'))}</label><textarea class="textarea" id="fb-message-body" rows="4"></textarea></div><label class="row text-sm"><input type="checkbox" id="fb-message-modal"> ${esc(tr('Montre kòm popup', 'Afficher en fenêtre popup'))}</label>`,
    footer: `<button type="button" class="btn btn-secondary" data-close>${esc(tr('Fèmen', 'Fermer'))}</button><button type="button" class="btn btn-primary" id="fb-message-save">${esc(tr('Pibliye', 'Publier'))}</button>`,
  });
  m.el.querySelector('[data-close]')?.addEventListener('click', () => m.close());
  m.el.querySelector('#fb-message-save')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget; setLoading(btn, true);
    try {
      const title = m.el.querySelector('#fb-message-title').value.trim();
      const body = m.el.querySelector('#fb-message-body').value.trim();
      if (!title || !body) throw new Error(tr('Mete tit la ak mesaj la.', 'Saisissez un titre et un message.'));
      const { error } = await db.from('pran_not_announcements').insert({ title, body, level: 'info', active: true, display_mode: m.el.querySelector('#fb-message-modal').checked ? 'modal' : 'banner' });
      if (error) throw error;
      m.close(); toast(tr('Mesaj la pibliye.', 'Message publié.'), 'success');
    } catch (err) { toast(handleError(err), 'error'); }
    finally { setLoading(btn, false); }
  });
}

installPanel();
refreshCampaigns();
