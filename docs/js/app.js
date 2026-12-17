import {
  FORMS,
  FORM_ORDER,
  buildSubmissionItems,
  createEmptyDraft,
  formBlockReason,
  formatQuantity,
  freeTotalVolume,
  getDraftQuantity,
  getForm,
  hasAnyQuantity,
  isOverLimit,
  normalizeDraft,
  submissionTotalVolume,
  summarizeItems
} from './forms.js';
import { brandMark, icon, itemArt } from './icons.js';
import {
  ApiError,
  api,
  getRejectNext,
  isAppOnline,
  isMockOffline,
  setMockOffline,
  setRejectNext
} from './api.js';
import * as db from './store.js';
import { debounce, esc, fmtDate, fmtM3, fmtNumber, normalizeToken, plural, uid } from './utils.js';

const viewEl = document.getElementById('view');
const tabbarEl = document.getElementById('tabbar');
const sheetRoot = document.getElementById('sheetRoot');
const toastRoot = document.getElementById('toastRoot');

const state = {
  booted: false,
  view: 'login',
  formId: null,
  detailId: null,
  loginContext: 'welcome',
  loginError: '',
  loginValue: '',
  loginBusy: false,
  access: null,
  profiles: [],
  activeProfileId: null,
  submissions: [],
  drafts: {},
  activeForm: null,
  historyFilter: 'all',
  profileDraft: null,
  profileErrors: {},
  sheet: null,
  pendingConfirm: null,
  online: true,
  flushing: false,
  flushingId: null,
  retryTimer: null,
  retryDelay: 5000,
  submitting: false,
  returnAfterLogin: null,
  mock: {
    offline: false,
    rejectNext: false,
    token: ''
  }
};

/* -------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* -------------------------------------------------------------------------- */

function getProfile(id) {
  return state.profiles.find((profile) => profile.id === id) || null;
}

function activeProfile() {
  return getProfile(state.activeProfileId) || state.profiles[0] || null;
}

function profileLabel(profile) {
  if (!profile) return '';
  return profile.type === 'company' ? profile.companyName : profile.name;
}

function profileAddressLine(profile) {
  if (!profile?.address) return '';
  return `${profile.address.street} ${profile.address.houseNumber}, ${profile.address.postalCode} ${profile.address.city}`;
}

function sortProfiles() {
  state.profiles.sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
}

function sortSubmissions() {
  state.submissions.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
}

function getCounts() {
  const counts = { all: state.submissions.length, sent: 0, pending: 0, failed: 0 };
  for (const submission of state.submissions) {
    if (submission.status === 'sent') counts.sent += 1;
    else if (submission.status === 'pending') counts.pending += 1;
    else if (submission.status === 'failed') counts.failed += 1;
  }
  return counts;
}

function buildCustomer(profile, constructionSite) {
  const address = {
    street: profile.address.street,
    houseNumber: profile.address.houseNumber,
    postalCode: profile.address.postalCode,
    city: profile.address.city
  };
  if (profile.type === 'company') {
    const customer = { type: 'company', companyName: profile.companyName };
    if (profile.contactName) customer.contactName = profile.contactName;
    if (profile.vatId) customer.vatId = profile.vatId;
    customer.address = address;
    customer.constructionSite = constructionSite || null;
    return customer;
  }
  return {
    type: 'private',
    name: profile.name,
    address,
    constructionSite: constructionSite || null
  };
}

function buildApiPayload(submission) {
  return {
    formId: submission.formId,
    customer: submission.customer,
    items: submission.items.map((item) => ({
      itemId: item.itemId,
      quantity: item.quantity,
      unit: item.unit
    })),
    confirmed: Boolean(submission.confirmed)
  };
}

function historySnapshot() {
  return {
    kompost: true,
    view: state.view,
    formId: state.view === 'form' ? state.formId : null,
    detailId: state.view === 'detail' ? state.detailId : null
  };
}

function updateHistory(mode) {
  try {
    if (mode === 'push') window.history.pushState(historySnapshot(), '');
    else if (mode === 'replace') window.history.replaceState(historySnapshot(), '');
  } catch (error) {
    /* History API ist in manchen Webviews eingeschränkt. */
  }
}

function extractTokenFromUrl() {
  const url = new URL(window.location.href);
  let token = url.searchParams.get('t') || url.searchParams.get('token') || '';
  let changed = false;
  if (url.searchParams.has('t')) {
    url.searchParams.delete('t');
    changed = true;
  }
  if (url.searchParams.has('token')) {
    url.searchParams.delete('token');
    changed = true;
  }
  if (url.hash && url.hash.length > 1) {
    const hashParams = new URLSearchParams(url.hash.slice(1));
    const hashToken = hashParams.get('t') || hashParams.get('token');
    if (hashToken) {
      token = hashToken;
      hashParams.delete('t');
      hashParams.delete('token');
      const rest = hashParams.toString();
      url.hash = rest ? `#${rest}` : '';
      changed = true;
    }
  }
  if (changed) {
    try {
      window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
    } catch (error) {
      /* ignore */
    }
  }
  return normalizeToken(token);
}

/* -------------------------------------------------------------------------- */
/* Toasts                                                                     */
/* -------------------------------------------------------------------------- */

let toastSequence = 0;

function showToast(message, type = 'info') {
  if (!message) return;
  const id = `toast-${++toastSequence}`;
  const iconName = type === 'success' ? 'check' : type === 'error' ? 'alert' : 'info';
  const el = document.createElement('div');
  el.className = `toast toast--${type}`;
  el.id = id;
  el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  el.innerHTML = `<span class="toast-icon">${icon(iconName)}</span><span>${esc(message)}</span>`;
  toastRoot.appendChild(el);
  requestAnimationFrame(() => el.classList.add('is-visible'));
  window.setTimeout(() => {
    el.classList.remove('is-visible');
    window.setTimeout(() => el.remove(), 260);
  }, 3400);
}

/* -------------------------------------------------------------------------- */
/* Local data                                                                 */
/* -------------------------------------------------------------------------- */

async function loadLocalData() {
  const [access, profiles, activeProfileId, drafts, submissions] = await Promise.all([
    db.kvGet('access', null),
    db.profilesAll(),
    db.kvGet('activeProfileId', null),
    db.kvGet('drafts', {}),
    db.submissionsAll()
  ]);
  state.profiles = Array.isArray(profiles) ? profiles : [];
  sortProfiles();
  state.activeProfileId = state.profiles.some((profile) => profile.id === activeProfileId)
    ? activeProfileId
    : state.profiles[0]?.id || null;
  state.drafts = drafts && typeof drafts === 'object' ? drafts : {};
  state.submissions = Array.isArray(submissions) ? submissions : [];
  sortSubmissions();
  state.access = access && access.valid ? access : null;
}

const saveDraftSoon = debounce(() => {
  db.kvSet('drafts', state.drafts).catch(() => {});
}, 150);

async function saveDraftsNow() {
  saveDraftSoon.cancel();
  try {
    await db.kvSet('drafts', state.drafts);
  } catch (error) {
    /* Speichern wird beim nächsten Versuch erneut angestoßen. */
  }
}

function persistActiveForm() {
  if (!state.activeForm) return;
  state.activeForm.updatedAt = Date.now();
  state.drafts[state.activeForm.formId] = state.activeForm;
  saveDraftSoon();
}

/* -------------------------------------------------------------------------- */
/* Auth & session                                                             */
/* -------------------------------------------------------------------------- */

async function attemptLogin(rawToken, { source = 'manual' } = {}) {
  const token = normalizeToken(rawToken);
  if (!token) {
    state.loginError = 'Bitte gib den Zugangscode ein.';
    renderView({ preserveScroll: true });
    return;
  }
  const previousAccess = state.access?.valid ? state.access : null;
  state.loginValue = token;
  state.loginBusy = true;
  state.loginError = '';
  renderView();

  try {
    const result = await api.validateSession(token);
    if (!result || !result.valid) throw new ApiError(401, 'token_invalid', 'Ungültiger Zugang.');
    state.access = { token, valid: true, lastCheckedAt: new Date().toISOString() };
    await db.kvSet('access', state.access);
    state.loginBusy = false;
    state.loginValue = '';
    state.loginError = '';
    state.activeForm = null;
    showToast('Zugang aktiv', 'success');
    await routeAfterLogin();
    flushQueue();
  } catch (error) {
    state.loginBusy = false;
    if (error instanceof ApiError && error.status === 401) {
      if (previousAccess && source === 'qr' && previousAccess.token !== token) {
        state.access = previousAccess;
        state.loginValue = '';
        showToast('Der QR-Code ist abgelaufen. Dein bisheriger Zugang bleibt aktiv.', 'error');
        await routeAfterLogin();
        validateAndFlush();
        return;
      }
      state.loginError =
        source === 'qr'
          ? 'Der Zugang aus dem QR-Code ist ungültig oder abgelaufen. Bitte scanne den QR-Code erneut.'
          : 'Dieser Zugangscode ist ungültig oder abgelaufen. Bitte prüfe deine Eingabe oder scanne den QR-Code erneut.';
      if (source === 'qr') state.loginContext = 'expired';
    } else if (error instanceof ApiError && error.code === 'network_error') {
      if (previousAccess && source === 'qr' && previousAccess.token !== token) {
        state.access = previousAccess;
        state.loginValue = '';
        showToast('Keine Verbindung – dein bisheriger Zugang bleibt aktiv.', 'info');
        await routeAfterLogin();
        return;
      }
      state.loginError = 'Keine Verbindung. Der Zugang kann erst geprüft werden, wenn du online bist.';
    } else {
      state.loginError = 'Der Zugang konnte nicht geprüft werden. Bitte versuche es erneut.';
    }
    if (source !== 'manual') state.loginValue = '';
    renderView();
  }
}

async function routeAfterLogin() {
  const returnTo = state.returnAfterLogin;
  state.returnAfterLogin = null;
  if (returnTo?.view === 'form' && returnTo.formId && FORMS[returnTo.formId] && state.profiles.length) {
    openForm(returnTo.formId, { historyMode: 'replace' });
    return;
  }
  if (returnTo?.view === 'detail' && returnTo.detailId && state.submissions.some((sub) => sub.id === returnTo.detailId)) {
    openDetail(returnTo.detailId, { historyMode: 'replace' });
    return;
  }
  if (state.profiles.length === 0) {
    startOnboardingProfile();
    showMain('onboardingProfile', { historyMode: 'replace' });
    return;
  }
  showMain('home', { historyMode: 'replace' });
}

async function validateAndFlush() {
  if (!state.access?.valid) return;
  if (!isAppOnline()) {
    refreshDynamic();
    return;
  }
  const tokenUsed = state.access.token;
  try {
    await api.validateSession(tokenUsed);
    if (state.access?.token === tokenUsed && state.access.valid) {
      state.access.lastCheckedAt = new Date().toISOString();
      await db.kvSet('access', state.access);
    }
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      if (state.access?.token === tokenUsed) await handleInvalidAccess();
      return;
    }
    if (error instanceof ApiError && error.code === 'network_error') {
      refreshDynamic();
      return;
    }
  }
  if (state.access?.valid) {
    state.retryDelay = 5000;
    flushQueue();
  }
}

async function handleInvalidAccess() {
  if (!state.access) return;
  if (state.activeForm) {
    state.drafts[state.activeForm.formId] = state.activeForm;
    await saveDraftsNow();
  }
  const currentView = state.view;
  if (currentView === 'form' && state.formId) {
    state.returnAfterLogin = { view: 'form', formId: state.formId };
  } else if (currentView === 'detail' && state.detailId) {
    state.returnAfterLogin = { view: 'detail', detailId: state.detailId };
  } else if (currentView !== 'login') {
    state.returnAfterLogin = { view: 'home' };
  }
  state.access = null;
  await db.kvDel('access');
  cancelRetry();
  state.activeForm = null;
  state.loginValue = '';
  state.loginContext = 'expired';
  state.loginError = '';
  state.loginBusy = false;
  state.sheet = null;
  state.pendingConfirm = null;
  renderSheet();
  showLogin({ context: 'expired', error: '', historyMode: 'replace' });
  showToast('Zugang abgelaufen – bitte QR-Code erneut scannen.', 'error');
}

function showLogoutConfirm() {
  openConfirm({
    title: 'Zugang entfernen?',
    text: 'Deine Profile, Entwürfe und der Verlauf bleiben auf diesem Gerät. Zum erneuten Anmelden brauchst du den QR-Code.',
    confirmLabel: 'Zugang entfernen',
    tone: 'danger',
    iconName: 'plug',
    onConfirm: async () => {
      state.access = null;
      state.returnAfterLogin = null;
      await db.kvDel('access');
      cancelRetry();
      state.loginValue = '';
      showLogin({ context: 'welcome', error: '', historyMode: 'replace' });
      showToast('Zugang entfernt', 'info');
    }
  });
}

/* -------------------------------------------------------------------------- */
/* Queue                                                                      */
/* -------------------------------------------------------------------------- */

function cancelRetry() {
  if (state.retryTimer) {
    window.clearTimeout(state.retryTimer);
    state.retryTimer = null;
  }
}

function scheduleRetry() {
  if (state.retryTimer) return;
  if (!state.access?.valid || !isAppOnline()) return;
  if (!state.submissions.some((sub) => sub.status === 'pending')) return;
  const delay = state.retryDelay;
  state.retryTimer = window.setTimeout(() => {
    state.retryTimer = null;
    flushQueue();
  }, delay);
}

async function updateSubmission(id, patch) {
  const index = state.submissions.findIndex((sub) => sub.id === id);
  if (index === -1) return null;
  const updated = { ...state.submissions[index], ...patch };
  state.submissions[index] = updated;
  await db.submissionPut(updated);
  return updated;
}

async function flushQueue({ manual = false } = {}) {
  if (state.flushing) {
    if (manual) showToast('Die Übertragung läuft bereits.', 'info');
    return;
  }
  if (!state.access?.valid) return;
  if (!isAppOnline()) {
    if (manual) showToast('Du bist offline – wir senden automatisch, sobald du wieder online bist.', 'info');
    refreshDynamic();
    return;
  }
  cancelRetry();
  state.flushing = true;
  refreshDynamic();

  let transientFailure = false;
  try {
    while (state.access?.valid && isAppOnline()) {
      const pending = state.submissions
        .filter((sub) => sub.status === 'pending')
        .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
      const sub = pending[0];
      if (!sub) break;
      state.flushingId = sub.id;
      refreshDynamic();

      const tokenUsed = state.access.token;
      try {
        const response = await api.submit(tokenUsed, sub.id, buildApiPayload(sub));
        const updated = await updateSubmission(sub.id, {
          status: 'sent',
          reference: response.reference,
          serverId: response.id,
          receivedAt: response.receivedAt,
          error: null,
          attempts: (sub.attempts || 0) + 1
        });
        state.flushingId = null;
        state.retryDelay = 5000;
        refreshDynamic();
      } catch (error) {
        state.flushingId = null;
        if (error instanceof ApiError && error.status === 401) {
          if (state.access?.token === tokenUsed) await handleInvalidAccess();
          break;
        }
        if (error instanceof ApiError && (error.status === 422 || error.status === 400)) {
          await updateSubmission(sub.id, {
            status: 'failed',
            error: error.message || 'Die Anlieferung wurde vom Server abgelehnt.',
            attempts: (sub.attempts || 0) + 1
          });
          refreshDynamic();
          continue;
        }
        transientFailure = true;
        await updateSubmission(sub.id, {
          attempts: (sub.attempts || 0) + 1,
          lastAttemptAt: new Date().toISOString()
        });
        break;
      }
    }
  } finally {
    state.flushing = false;
    state.flushingId = null;
    refreshDynamic();
    if (transientFailure) {
      state.retryDelay = Math.min(60000, state.retryDelay * 2);
      if (manual) showToast('Übertragung fehlgeschlagen – wir versuchen es automatisch erneut.', 'error');
      else refreshDynamic();
      scheduleRetry();
    } else if (state.submissions.some((sub) => sub.status === 'pending')) {
      scheduleRetry();
    }
  }
}

async function handleNetworkChange() {
  const wasOnline = state.online;
  state.online = isAppOnline();
  state.mock.offline = isMockOffline();
  if (!state.online) {
    cancelRetry();
    refreshDynamic();
    return;
  }
  if (!wasOnline) state.retryDelay = 5000;
  refreshDynamic();
  if (state.access?.valid) validateAndFlush();
}

/* -------------------------------------------------------------------------- */
/* Navigation & rendering                                                     */
/* -------------------------------------------------------------------------- */

function showMain(view, { historyMode = 'replace', preserveScroll = false } = {}) {
  if (view === 'onboardingProfile') {
    if (state.profiles.length > 0 && !state.profileDraft) {
      view = 'home';
    } else if (!state.profileDraft) {
      startOnboardingProfile();
    }
  }
  if (view === 'home' && state.profiles.length === 0) {
    startOnboardingProfile();
    view = 'onboardingProfile';
  }
  state.view = view;
  state.formId = null;
  state.detailId = null;
  renderView({ preserveScroll });
  updateHistory(historyMode);
}

function showLogin({ context = 'welcome', error = '', historyMode = 'replace' } = {}) {
  state.view = 'login';
  state.loginContext = context;
  state.loginError = error;
  state.loginBusy = false;
  state.formId = null;
  state.detailId = null;
  renderView();
  updateHistory(historyMode);
}

function openForm(formId, { historyMode = 'push', preserveScroll = false } = {}) {
  const form = getForm(formId);
  if (!form) return;
  if (state.profiles.length === 0) {
    startOnboardingProfile();
    showMain('onboardingProfile', { historyMode: 'replace' });
    return;
  }
  if (!getProfile(state.activeProfileId)) {
    state.activeProfileId = state.profiles[0].id;
    db.kvSet('activeProfileId', state.activeProfileId).catch(() => {});
  }
  const saved = state.drafts[formId];
  const draft = normalizeDraft(formId, saved, state.activeProfileId);
  draft.profileId = state.activeProfileId;
  state.activeForm = draft;
  state.drafts[formId] = draft;
  state.view = 'form';
  state.formId = formId;
  state.detailId = null;
  saveDraftsNow();
  renderView({ preserveScroll });
  updateHistory(historyMode);
}

function openDetail(id, { historyMode = 'push' } = {}) {
  const sub = state.submissions.find((item) => item.id === id);
  if (!sub) {
    showToast('Eintrag nicht gefunden.', 'error');
    showMain('history', { historyMode: 'replace' });
    return;
  }
  state.view = 'detail';
  state.detailId = id;
  state.formId = null;
  renderView();
  updateHistory(historyMode);
}

function switchTab(tab) {
  if (!['home', 'history', 'profile'].includes(tab)) return;
  if (state.view === tab) {
    window.scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }
  showMain(tab, { historyMode: 'replace' });
}

async function leaveForm() {
  if (state.activeForm) {
    state.activeForm.updatedAt = Date.now();
    state.drafts[state.activeForm.formId] = state.activeForm;
  }
  await saveDraftsNow();
  state.activeForm = null;
  showMain('home', { historyMode: 'replace' });
}

function backToHistoryFromDetail() {
  const sub = state.submissions.find((item) => item.id === state.detailId);
  if (sub && state.historyFilter !== 'all' && sub.status !== state.historyFilter) {
    state.historyFilter = 'all';
  }
  showMain('history', { historyMode: 'replace' });
}

function renderView({ preserveScroll = false } = {}) {
  const scrollY = window.scrollY;
  let html = '';
  let title = 'Kompost';
  switch (state.view) {
    case 'login':
      html = viewLogin();
      title = 'Zugang · Kompost';
      break;
    case 'onboardingProfile':
      html = viewOnboarding();
      title = 'Profil einrichten · Kompost';
      break;
    case 'form':
      html = viewForm();
      title = `${getForm(state.formId)?.title || 'Anlieferung'} · Kompost`;
      break;
    case 'history':
      html = viewHistory();
      title = 'Verlauf · Kompost';
      break;
    case 'detail':
      html = viewDetail();
      title = 'Anlieferung · Kompost';
      break;
    case 'profile':
      html = viewProfile();
      title = 'Meine Daten · Kompost';
      break;
    case 'home':
    default:
      html = viewHome();
      title = 'Kompost – Anlieferung erfassen';
      break;
  }
  const showTabs = ['home', 'history', 'profile'].includes(state.view);
  viewEl.className = `view view--${state.view}${showTabs ? ' has-tabbar' : ''}`;
  viewEl.innerHTML = html;
  if (state.view === 'form') updateSubmitState();
  renderTabbar();
  document.title = title;
  if (preserveScroll) window.scrollTo(0, scrollY);
  else window.scrollTo(0, 0);
}

function refreshDynamic() {
  if (state.sheet?.type === 'profileEditor') return;
  if (['home', 'history', 'detail', 'profile'].includes(state.view)) {
    if (state.view === 'detail' && !state.submissions.some((sub) => sub.id === state.detailId)) return;
    renderView({ preserveScroll: true });
  }
}

function renderTabbar() {
  const show = ['home', 'history', 'profile'].includes(state.view);
  tabbarEl.hidden = !show;
  if (!show) {
    tabbarEl.innerHTML = '';
    return;
  }
  const counts = getCounts();
  const badgeCount = counts.pending + counts.failed;
  const badgeClass = counts.pending === 0 && counts.failed > 0 ? ' tab-badge--danger' : '';
  const tabs = [
    { id: 'home', label: 'Start', iconName: 'home' },
    { id: 'history', label: 'Verlauf', iconName: 'history' },
    { id: 'profile', label: 'Profil', iconName: 'user' }
  ];
  tabbarEl.innerHTML = tabs
    .map((tab) => {
      const active = state.view === tab.id;
      const badge =
        tab.id === 'history' && badgeCount > 0
          ? `<span class="tab-badge${badgeClass}">${badgeCount > 99 ? '99+' : badgeCount}</span>`
          : '';
      return `<button type="button" class="tab${active ? ' active' : ''}" data-action="nav" data-tab="${tab.id}" ${active ? 'aria-current="page"' : ''}>
        <span class="tab-icon">${icon(tab.iconName)}${badge}</span>
        <span class="tab-label">${tab.label}</span>
      </button>`;
    })
    .join('');
}

/* -------------------------------------------------------------------------- */
/* Sheets                                                                     */
/* -------------------------------------------------------------------------- */

function openSheet(sheet) {
  state.sheet = sheet;
  renderSheet();
}

function closeSheet() {
  state.sheet = null;
  state.pendingConfirm = null;
  renderSheet();
}

function renderSheet() {
  if (!state.sheet) {
    sheetRoot.innerHTML = '';
    document.body.classList.remove('sheet-open');
    return;
  }
  let content = '';
  switch (state.sheet.type) {
    case 'profilePicker':
      content = sheetProfilePicker();
      break;
    case 'profileEditor':
      content = sheetProfileEditor();
      break;
    case 'confirm':
      content = sheetConfirm();
      break;
    case 'info':
      content = sheetInfo();
      break;
    default:
      content = '';
  }
  if (!content) {
    sheetRoot.innerHTML = '';
    document.body.classList.remove('sheet-open');
    return;
  }
  sheetRoot.innerHTML = `<div class="sheet-backdrop" data-action="close-sheet"></div>
    <section class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheetTitle" tabindex="-1">
      ${content}
    </section>`;
  document.body.classList.add('sheet-open');
  const focusTarget =
    sheetRoot.querySelector('[data-autofocus]') ||
    sheetRoot.querySelector('.sheet input:not([type="hidden"]), .sheet button, .sheet');
  if (focusTarget) {
    try {
      focusTarget.focus({ preventScroll: true });
    } catch (error) {
      /* ignore */
    }
  }
}

function openConfirm({ title, text, confirmLabel = 'Bestätigen', cancelLabel = 'Abbrechen', tone = 'danger', iconName = 'alert', onConfirm }) {
  state.pendingConfirm = { title, text, confirmLabel, cancelLabel, tone, iconName, onConfirm };
  openSheet({ type: 'confirm' });
}

function sheetConfirm() {
  const confirm = state.pendingConfirm;
  if (!confirm) return '';
  return `
    <div class="sheet-head">
      <div class="confirm-icon confirm-icon--${confirm.tone}">${icon(confirm.iconName)}</div>
      <button type="button" class="icon-btn sheet-close" data-action="close-sheet" aria-label="Schließen">${icon('close')}</button>
    </div>
    <h2 id="sheetTitle" class="display sheet-title">${esc(confirm.title)}</h2>
    <p class="sheet-sub">${esc(confirm.text)}</p>
    <div class="sheet-actions sheet-actions--row">
      <button type="button" class="btn btn-secondary" data-action="confirm-cancel">${esc(confirm.cancelLabel)}</button>
      <button type="button" class="btn ${confirm.tone === 'danger' ? 'btn-danger' : 'btn-primary'}" data-action="confirm-accept" data-autofocus>${esc(confirm.confirmLabel)}</button>
    </div>`;
}

function openProfilePicker() {
  openSheet({ type: 'profilePicker' });
}

function sheetProfilePicker() {
  const activeId = state.activeProfileId;
  const rows = state.profiles
    .map((profile) => {
      const active = profile.id === activeId;
      return `<div class="pick-row${active ? ' is-active' : ''}">
        <button type="button" class="pick-main" data-action="pick-profile" data-profile-id="${esc(profile.id)}">
          <span class="avatar avatar--${profile.type}">${icon(profile.type === 'company' ? 'building' : 'user')}</span>
          <span class="pick-text">
            <span class="pick-type">${profile.type === 'company' ? 'Firma' : 'Privat'}</span>
            <strong>${esc(profileLabel(profile))}</strong>
            <small>${esc(profileAddressLine(profile))}</small>
          </span>
          ${active ? `<span class="pick-check">${icon('check')}</span>` : ''}
        </button>
        <button type="button" class="icon-btn pick-edit" data-action="edit-profile" data-profile-id="${esc(profile.id)}" aria-label="Profil ${esc(profileLabel(profile))} bearbeiten">${icon('edit')}</button>
      </div>`;
    })
    .join('');
  return `
    <div class="sheet-grip" aria-hidden="true"></div>
    <div class="sheet-head">
      <div>
        <p class="eyebrow">Profil</p>
        <h2 id="sheetTitle" class="display sheet-title">Wer liefert an?</h2>
      </div>
      <button type="button" class="icon-btn sheet-close" data-action="close-sheet" aria-label="Schließen">${icon('close')}</button>
    </div>
    <p class="sheet-sub">${state.view === 'form' ? 'Die Mengen bleiben erhalten – es wechseln nur die Kontaktdaten.' : 'Wähle, für wen du die Anlieferung erfasst.'}</p>
    <div class="pick-list">${rows}</div>
    <div class="sheet-actions">
      <button type="button" class="btn btn-secondary btn-block" data-action="add-profile">${icon('plus')} Profil hinzufügen</button>
    </div>`;
}

function openProfileEditor(profileId, returnTo = 'profile') {
  const existing = profileId ? getProfile(profileId) : null;
  state.profileDraft = existing ? profileToDraft(existing) : emptyProfileDraft('private');
  state.profileErrors = {};
  openSheet({ type: 'profileEditor', editingId: existing?.id || null, returnTo });
}

function sheetProfileEditor() {
  const editing = Boolean(state.sheet?.editingId);
  const canDelete = editing && state.profiles.length > 1;
  return `
    <div class="sheet-grip" aria-hidden="true"></div>
    <div class="sheet-head">
      <div>
        <p class="eyebrow">Meine Daten</p>
        <h2 id="sheetTitle" class="display sheet-title">${editing ? 'Profil bearbeiten' : 'Neues Profil'}</h2>
      </div>
      <button type="button" class="icon-btn sheet-close" data-action="close-sheet" aria-label="Schließen">${icon('close')}</button>
    </div>
    <p class="sheet-sub">Diese Angaben bleiben auf deinem Gerät und werden nur mit der Anlieferung übermittelt.</p>
    <form id="profileEditorForm" class="profile-form" novalidate>
      ${profileFieldsHtml()}
      <div class="sheet-actions sheet-actions--stack">
        <button type="submit" class="btn btn-primary btn-block">${icon('check')} Profil speichern</button>
        ${canDelete ? `<button type="button" class="btn btn-ghost btn-block btn-danger-text" data-action="delete-profile" data-profile-id="${esc(state.sheet.editingId)}">${icon('trash')} Profil löschen</button>` : ''}
      </div>
    </form>`;
}

function openInfoSheet() {
  openSheet({ type: 'info' });
}

function sheetInfo() {
  return `
    <div class="sheet-grip" aria-hidden="true"></div>
    <div class="sheet-head">
      <div>
        <p class="eyebrow">Über diese App</p>
        <h2 id="sheetTitle" class="display sheet-title">Quellen &amp; Hinweise</h2>
      </div>
      <button type="button" class="icon-btn sheet-close" data-action="close-sheet" aria-label="Schließen">${icon('close')}</button>
    </div>
    <div class="info-content">
      <p><strong>Kompost – Anlieferung erfassen</strong><br>Demo-Version mit simulierter API. Es werden keine Daten an einen Server übertragen; Profile, Verlauf und Warteschlange bleiben in diesem Browser.</p>
      <h3>Wappen</h3>
      <p><strong>Stadtgemeinde Perg:</strong> „AUT Perg COA.svg“, Wikimedia Commons, Quelle: Perger Gemeindezeitung. Gemeinfrei nach § 7 UrhG (amtliches Werk).</p>
      <p><strong>Marktgemeinde Naarn:</strong> „AUT Naarn im Machlande COA.jpg“, Wikimedia Commons, Quelle: Marktgemeinde Naarn. Gemeinfrei nach § 7 UrhG (amtliches Werk).</p>
      <p class="info-small">Für die Verwendung amtlicher Wappen können unabhängig vom Urheberrecht eigene Nutzungsregeln gelten.</p>
      <h3>Schriften</h3>
      <p>„DM Sans“ und „Fraunces“ unter der SIL Open Font License 1.1, lokal eingebunden.</p>
      <h3>Daten auf diesem Gerät</h3>
      <p>Profil-, Entwurfs-, Warteschlangen- und Verlaufsdaten liegen in IndexedDB. Wenn du die Browserdaten löschst, werden auch diese lokalen Daten entfernt.</p>
    </div>
    <div class="sheet-actions">
      <button type="button" class="btn btn-secondary btn-block" data-action="close-sheet">Schließen</button>
    </div>`;
}

/* -------------------------------------------------------------------------- */
/* Profile                                                                    */
/* -------------------------------------------------------------------------- */

function emptyProfileDraft(type = 'private') {
  return {
    id: null,
    type,
    name: '',
    companyName: '',
    contactName: '',
    vatId: '',
    street: '',
    houseNumber: '',
    postalCode: '',
    city: ''
  };
}

function profileToDraft(profile) {
  return {
    id: profile.id,
    type: profile.type,
    name: profile.name || '',
    companyName: profile.companyName || '',
    contactName: profile.contactName || '',
    vatId: profile.vatId || '',
    street: profile.address?.street || '',
    houseNumber: profile.address?.houseNumber || '',
    postalCode: profile.address?.postalCode || '',
    city: profile.address?.city || ''
  };
}

function validateProfileDraft(draft) {
  const errors = {};
  const isCompany = draft.type === 'company';
  if (isCompany) {
    if (!draft.companyName.trim()) errors.companyName = 'Bitte gib den Firmennamen ein.';
  } else if (!draft.name.trim()) {
    errors.name = 'Bitte gib deinen Namen ein.';
  }
  if (!draft.street.trim()) errors.street = 'Bitte gib die Straße ein.';
  if (!draft.houseNumber.trim()) errors.houseNumber = 'Bitte gib die Hausnummer ein.';
  if (!/^\d{4}$/.test(draft.postalCode.trim())) errors.postalCode = 'Bitte gib eine 4-stellige PLZ ein.';
  if (!draft.city.trim()) errors.city = 'Bitte gib den Ort ein.';
  return errors;
}

function startOnboardingProfile() {
  state.profileDraft = emptyProfileDraft('private');
  state.profileErrors = {};
}

function focusFirstProfileError(container) {
  const firstKey = Object.keys(state.profileErrors)[0];
  if (!firstKey || !container) return;
  const input = container.querySelector(`[data-profile-field="${firstKey}"]`);
  if (input) {
    try {
      input.focus({ preventScroll: false });
    } catch (error) {
      /* ignore */
    }
  }
}

async function saveProfileFromDraft() {
  if (!state.profileDraft) return;
  const errors = validateProfileDraft(state.profileDraft);
  state.profileErrors = errors;
  if (Object.keys(errors).length > 0) {
    if (state.view === 'onboardingProfile') {
      renderView({ preserveScroll: true });
      focusFirstProfileError(viewEl);
    } else {
      renderSheet();
      focusFirstProfileError(sheetRoot);
    }
    return;
  }

  const draft = state.profileDraft;
  const isCompany = draft.type === 'company';
  const existing = draft.id ? getProfile(draft.id) : null;
  const now = new Date().toISOString();
  const profile = {
    id: existing?.id || uid(),
    type: draft.type,
    address: {
      street: draft.street.trim(),
      houseNumber: draft.houseNumber.trim(),
      postalCode: draft.postalCode.trim(),
      city: draft.city.trim()
    },
    createdAt: existing?.createdAt || now,
    updatedAt: now
  };
  if (isCompany) {
    profile.companyName = draft.companyName.trim();
    if (draft.contactName.trim()) profile.contactName = draft.contactName.trim();
    if (draft.vatId.trim()) profile.vatId = draft.vatId.trim().toUpperCase();
  } else {
    profile.name = draft.name.trim();
  }

  await db.profilePut(profile);
  const index = state.profiles.findIndex((item) => item.id === profile.id);
  if (index >= 0) state.profiles[index] = profile;
  else state.profiles.push(profile);
  sortProfiles();

  let activeChanged = false;
  if (!existing) {
    state.activeProfileId = profile.id;
    await db.kvSet('activeProfileId', profile.id);
    activeChanged = true;
  }

  state.profileErrors = {};
  state.profileDraft = null;

  if (state.view === 'onboardingProfile') {
    showToast('Profil gespeichert', 'success');
    showMain('home', { historyMode: 'replace' });
    return;
  }

  if (activeChanged && state.activeForm) {
    state.activeForm.profileId = profile.id;
    state.activeForm.confirmed = false;
    state.drafts[state.activeForm.formId] = state.activeForm;
    saveDraftSoon();
  }

  closeSheet();
  showToast(existing ? 'Profil aktualisiert' : 'Profil hinzugefügt', 'success');
  renderView({ preserveScroll: true });
}

function setProfileType(type) {
  if (!['private', 'company'].includes(type) || !state.profileDraft) return;
  if (state.profileDraft.type === type) return;
  state.profileDraft.type = type;
  state.profileErrors = {};
  if (state.view === 'onboardingProfile') renderView({ preserveScroll: true });
  else renderSheet();
}

async function pickProfile(profileId) {
  const profile = getProfile(profileId);
  if (!profile) return;
  const changed = state.activeProfileId !== profile.id;
  if (changed) {
    state.activeProfileId = profile.id;
    await db.kvSet('activeProfileId', profile.id);
    if (state.activeForm) {
      state.activeForm.profileId = profile.id;
      state.activeForm.confirmed = false;
      persistActiveForm();
    }
  }
  const fromPicker = state.sheet?.type === 'profilePicker';
  if (fromPicker) closeSheet();
  if (state.view === 'form') renderView({ preserveScroll: true });
  else renderView({ preserveScroll: true });
  if (changed) {
    if (state.view === 'form') await saveDraftsNow();
    if (!fromPicker) showToast(`Profil: ${profileLabel(profile)}`, 'success');
  }
}

function requestDeleteProfile(profileId) {
  if (state.profiles.length <= 1) {
    showToast('Mindestens ein Profil muss erhalten bleiben.', 'info');
    return;
  }
  const profile = getProfile(profileId);
  if (!profile) return;
  openConfirm({
    title: 'Profil löschen?',
    text: `„${profileLabel(profile)}“ wird von diesem Gerät entfernt. Bereits gesendete oder wartende Anlieferungen bleiben unverändert.`,
    confirmLabel: 'Profil löschen',
    tone: 'danger',
    iconName: 'trash',
    onConfirm: async () => {
      await db.profileDelete(profileId);
      state.profiles = state.profiles.filter((item) => item.id !== profileId);
      if (state.activeProfileId === profileId) {
        state.activeProfileId = state.profiles[0]?.id || null;
        await db.kvSet('activeProfileId', state.activeProfileId);
      }
      let draftsChanged = false;
      for (const draft of Object.values(state.drafts)) {
        if (draft.profileId === profileId) {
          draft.profileId = state.activeProfileId;
          draft.confirmed = false;
          draftsChanged = true;
        }
      }
      if (state.activeForm && state.activeForm.profileId === profileId) {
        state.activeForm.profileId = state.activeProfileId;
        state.activeForm.confirmed = false;
        draftsChanged = true;
      }
      if (draftsChanged) await saveDraftsNow();
      state.sheet = null;
      state.pendingConfirm = null;
      renderSheet();
      showToast('Profil gelöscht', 'success');
      if (state.profiles.length === 0) {
        startOnboardingProfile();
        showMain('onboardingProfile', { historyMode: 'replace' });
      } else if (state.view === 'form') {
        renderView({ preserveScroll: true });
      } else {
        renderView({ preserveScroll: true });
      }
    }
  });
}

/* -------------------------------------------------------------------------- */
/* Form interactions                                                          */
/* -------------------------------------------------------------------------- */

function changeQuantity(itemId, delta) {
  const form = getForm(state.activeForm?.formId);
  if (!form || form.kind !== 'free' || !state.activeForm) return;
  const current = getDraftQuantity(state.activeForm, itemId);
  const next = Math.max(0, Math.min(99, current + delta));
  if (next === current) return;
  state.activeForm.items[itemId] = next;
  persistActiveForm();
  updateFreeFormDom(itemId, delta > 0 ? 1 : -1);
}

function updateFreeFormDom(itemId, direction = 0) {
  const form = getForm(state.activeForm?.formId);
  if (!form || form.kind !== 'free') return;
  const valueEl = viewEl.querySelector(`[data-step-value="${itemId}"]`);
  if (valueEl) {
    valueEl.textContent = String(getDraftQuantity(state.activeForm, itemId));
    if (direction) {
      valueEl.classList.remove('bump-up', 'bump-down');
      void valueEl.offsetWidth;
      valueEl.classList.add(direction > 0 ? 'bump-up' : 'bump-down');
    }
  }
  for (const kind of ['dec', 'inc']) {
    const btn = viewEl.querySelector(`[data-action="qty-${kind}"][data-item-id="${itemId}"]`);
    if (!btn) continue;
    const qty = getDraftQuantity(state.activeForm, itemId);
    btn.disabled = kind === 'dec' ? qty <= 0 : qty >= 99;
  }

  const total = freeTotalVolume(form, state.activeForm);
  const limit = form.limit || 5;
  const totalEl = viewEl.querySelector('#freeTotalValue');
  if (totalEl) totalEl.innerHTML = `${fmtNumber(total, { maximumFractionDigits: 2 })}<small> m³</small>`;
  const meter = viewEl.querySelector('#freeMeterFill');
  if (meter) {
    meter.style.width = `${Math.min(100, (total / limit) * 100)}%`;
    meter.classList.toggle('is-over', total > limit + 1e-9);
  }
  const totalHint = viewEl.querySelector('#freeTotalHint');
  if (totalHint) {
    if (total > limit + 1e-9) totalHint.textContent = `${fmtM3(total - limit)} über der kostenlosen Grenze`;
    else if (Math.abs(total - limit) < 1e-9 && total > 0) totalHint.textContent = 'Grenze von 5 m³ erreicht';
    else if (total > 0) totalHint.textContent = `Noch ${fmtM3(limit - total)} bis zur kostenlosen Grenze`;
    else totalHint.textContent = `Bis zu ${fmtM3(limit)} kostenlos`;
  }
  const notice = viewEl.querySelector('#overLimitNotice');
  if (notice) notice.hidden = !(total > limit + 1e-9);
  updateSubmitState();
}

function updateSubmitState() {
  const button = viewEl.querySelector('#deliverySubmit');
  if (!button) return;
  const form = getForm(state.activeForm?.formId);
  if (!form || !state.activeForm) return;
  const profile = getProfile(state.activeForm.profileId) || activeProfile();
  const reason = state.submitting ? null : formBlockReason(form, state.activeForm, profile, state.activeForm.confirmed);
  button.disabled = state.submitting || Boolean(reason);
  button.innerHTML = state.submitting
    ? `<span class="spinner spinner--light"></span> Wird gespeichert …`
    : `${icon('send')} Anlieferung absenden`;
  const hintEl = viewEl.querySelector('#deliveryHint');
  if (hintEl) {
    if (reason) hintEl.textContent = reason;
    else if (!state.online) hintEl.innerHTML = `${icon('cloud-off')} Offline – wird gespeichert und automatisch gesendet.`;
    else hintEl.innerHTML = `${icon('shield')} Daten bleiben auf diesem Gerät, bis du absendest.`;
  }
}

function sanitizePaidValue(unit, raw) {
  if (unit === 'stk') return String(raw).replace(/\D/g, '').slice(0, 4);
  let value = String(raw).replace(/[^\d.,]/g, '').replace(/\./g, ',');
  const parts = value.split(',');
  if (parts.length > 2) value = `${parts[0]},${parts.slice(1).join('')}`;
  if (value.includes(',')) {
    const [whole, decimals = ''] = value.split(',');
    value = `${whole.slice(0, 4)},${decimals.slice(0, 2)}`;
  } else {
    value = value.slice(0, 4);
  }
  return value;
}

async function submitActiveForm() {
  if (state.submitting || !state.activeForm) return;
  const form = getForm(state.activeForm.formId);
  if (!form) return;
  const draft = state.activeForm;
  const profile = getProfile(draft.profileId) || activeProfile();
  const reason = formBlockReason(form, draft, profile, draft.confirmed);
  if (reason) {
    showToast(reason, 'error');
    updateSubmitState();
    return;
  }
  state.submitting = true;
  updateSubmitState();
  try {
    const site = form.kind === 'paid' ? String(draft.fields.constructionSite || '').trim() : '';
    const items = buildSubmissionItems(form, draft);
    const submission = {
      id: uid(),
      createdAt: new Date().toISOString(),
      formId: form.id,
      formTitle: form.kind === 'paid' ? 'Kostenpflichtige Anlieferung' : form.title,
      listTitle: form.kind === 'paid' ? 'Kostenpflichtig' : `${form.shortTitle} · Kostenlos`,
      formSubtitle: form.kind === 'paid' ? 'Über 5 m³' : `${form.eyebrow} · bis ${form.limit} m³`,
      accent: form.accent,
      crest: form.crest || null,
      profileId: profile.id,
      profileType: profile.type,
      profileLabel: profileLabel(profile),
      customer: buildCustomer(profile, site),
      items,
      confirmed: true,
      totalVolume: form.kind === 'free' ? submissionTotalVolume(items) : null,
      status: 'pending',
      reference: null,
      serverId: null,
      receivedAt: null,
      error: null,
      attempts: 0,
      draftSnapshot: JSON.parse(JSON.stringify({ ...draft, confirmed: false }))
    };
    await db.submissionPut(submission);
    state.submissions.push(submission);
    sortSubmissions();
    delete state.drafts[form.id];
    await saveDraftsNow();
    state.activeForm = null;
    state.submitting = false;
    openDetail(submission.id, { historyMode: 'replace' });
    if (isAppOnline()) flushQueue();
    else refreshDynamic();
  } catch (error) {
    state.submitting = false;
    updateSubmitState();
    showToast('Speichern auf dem Gerät fehlgeschlagen. Bitte versuche es erneut.', 'error');
  }
}

async function editFailedSubmission(id) {
  const sub = state.submissions.find((item) => item.id === id);
  if (!sub) return;
  if (!FORMS[sub.formId]) {
    showToast('Dieses Formular ist nicht mehr verfügbar.', 'error');
    return;
  }
  const profile = getProfile(sub.profileId) || activeProfile();
  if (!profile) {
    showToast('Kein Profil vorhanden. Bitte lege zuerst ein Profil an.', 'error');
    return;
  }
  state.activeProfileId = profile.id;
  await db.kvSet('activeProfileId', profile.id);
  const draft = normalizeDraft(sub.formId, sub.draftSnapshot, profile.id);
  draft.profileId = profile.id;
  draft.confirmed = false;
  draft.updatedAt = Date.now();
  state.drafts[sub.formId] = draft;
  await saveDraftsNow();
  await db.submissionDelete(id);
  state.submissions = state.submissions.filter((item) => item.id !== id);
  state.activeForm = draft;
  showToast('Eintrag zum Bearbeiten geöffnet.', 'info');
  openForm(sub.formId, { historyMode: 'replace' });
}

function requestDeleteSubmission(id) {
  const sub = state.submissions.find((item) => item.id === id);
  if (!sub) return;
  if (state.flushingId === id) {
    showToast('Diese Anlieferung wird gerade gesendet – bitte warte einen Moment.', 'info');
    return;
  }
  let text = 'Der Eintrag wird nur auf diesem Gerät entfernt. Beim Empfänger bleibt die Anlieferung bestehen.';
  if (sub.status === 'pending') {
    text = 'Diese Anlieferung wurde noch nicht übermittelt. Wenn du den Eintrag löschst, wird sie nicht gesendet.';
  } else if (sub.status === 'failed') {
    text = 'Der fehlgeschlagene Eintrag wird nur von diesem Gerät entfernt.';
  }
  openConfirm({
    title: 'Eintrag löschen?',
    text,
    confirmLabel: 'Eintrag löschen',
    tone: 'danger',
    iconName: 'trash',
    onConfirm: async () => {
      await db.submissionDelete(id);
      state.submissions = state.submissions.filter((item) => item.id !== id);
      showToast('Eintrag gelöscht', 'success');
      if (state.view === 'detail') showMain('history', { historyMode: 'replace' });
      else refreshDynamic();
    }
  });
}

function showClearHistoryConfirm() {
  const removable = state.submissions.filter((sub) => sub.status !== 'pending' && state.flushingId !== sub.id);
  if (removable.length === 0) {
    showToast('Keine gesendeten oder fehlgeschlagenen Einträge vorhanden.', 'info');
    return;
  }
  openConfirm({
    title: 'Verlauf leeren?',
    text: 'Gesendete und fehlgeschlagene Einträge werden von diesem Gerät entfernt. Wartende Anlieferungen bleiben erhalten. Beim Empfänger bleiben bereits übermittelte Anlieferungen bestehen.',
    confirmLabel: 'Verlauf leeren',
    tone: 'danger',
    iconName: 'trash',
    onConfirm: async () => {
      const keep = [];
      for (const sub of state.submissions) {
        if (sub.status !== 'pending' && state.flushingId !== sub.id) {
          await db.submissionDelete(sub.id);
        } else {
          keep.push(sub);
        }
      }
      state.submissions = keep;
      showToast('Verlauf geleert', 'success');
      if (['profile', 'history', 'home'].includes(state.view)) renderView({ preserveScroll: true });
    }
  });
}

function showClearAllConfirm() {
  if (state.flushing) {
    showToast('Bitte warte kurz, bis die laufende Übertragung abgeschlossen ist.', 'info');
    return;
  }
  openConfirm({
    title: 'Alle lokalen Daten löschen?',
    text: 'Profile, Entwürfe, Warteschlange und Verlauf werden von diesem Gerät entfernt. Der Zugang wird ebenfalls getrennt. Das kann nicht rückgängig gemacht werden.',
    confirmLabel: 'Alles löschen',
    tone: 'danger',
    iconName: 'trash',
    onConfirm: async () => {
      cancelRetry();
      await db.clearAllData();
      state.access = null;
      state.profiles = [];
      state.activeProfileId = null;
      state.submissions = [];
      state.drafts = {};
      state.activeForm = null;
      state.profileDraft = null;
      state.profileErrors = {};
      state.returnAfterLogin = null;
      state.loginValue = '';
      state.sheet = null;
      state.pendingConfirm = null;
      renderSheet();
      showLogin({ context: 'welcome', error: '', historyMode: 'replace' });
      showToast('Alle lokalen Daten gelöscht', 'success');
    }
  });
}

function showResetDemoConfirm() {
  if (state.flushing) {
    showToast('Bitte warte kurz, bis die laufende Übertragung abgeschlossen ist.', 'info');
    return;
  }
  openConfirm({
    title: 'Demo zurücksetzen?',
    text: 'Alle lokalen Daten und der simulierte Server werden zurückgesetzt. Der Demo-Zugangscode ist danach wieder DEMO2026.',
    confirmLabel: 'Demo zurücksetzen',
    tone: 'danger',
    iconName: 'refresh',
    onConfirm: async () => {
      cancelRetry();
      api.mock.resetServer();
      await db.clearAllData();
      state.sheet = null;
      state.pendingConfirm = null;
      state.access = null;
      state.profiles = [];
      state.activeProfileId = null;
      state.submissions = [];
      state.drafts = {};
      state.activeForm = null;
      state.profileDraft = null;
      state.profileErrors = {};
      state.returnAfterLogin = null;
      state.loginValue = '';
      state.mock = {
        offline: isMockOffline(),
        rejectNext: getRejectNext(),
        token: api.mock.activeToken()
      };
      state.online = isAppOnline();
      renderSheet();
      showLogin({ context: 'welcome', error: '', historyMode: 'replace' });
      showToast('Demo zurückgesetzt', 'success');
    }
  });
}

/* -------------------------------------------------------------------------- */
/* Views                                                                      */
/* -------------------------------------------------------------------------- */

function brandHeader(extraClass = '') {
  return `<div class="brand ${extraClass}">
    <span class="brand-mark">${brandMark()}</span>
    <span class="brand-text"><strong>Kompost</strong><small>Anlieferung erfassen</small></span>
  </div>`;
}

function viewLogin() {
  if (state.loginBusy) {
    return `<div class="login-screen login-screen--checking">
      <div class="login-checking">
        <span class="brand-mark brand-mark--large">${brandMark()}</span>
        <span class="spinner spinner--large"></span>
        <h1 class="display">Zugang wird geprüft …</h1>
        <p>Einen kurzen Moment bitte.</p>
      </div>
    </div>`;
  }
  const expired = state.loginContext === 'expired';
  const token = api.mock.activeToken();
  return `<div class="login-screen">
    <header class="login-top">${brandHeader()}</header>
    <div class="login-visual" aria-hidden="true">
      <div class="visual-blob visual-blob--one"></div>
      <div class="visual-blob visual-blob--two"></div>
      <div class="visual-leaf">
        <svg viewBox="0 0 220 160">
          <path d="M26 145c30-52 74-89 148-109" fill="none" stroke="#E9B45C" stroke-width="5" stroke-linecap="round"/>
          <path d="M89 94C70 63 82 32 126 20c16 33 4 63-37 74Z" fill="#F8E9C9"/>
          <path d="M112 116c9-35 36-56 79-60-5 35-32 56-79 60Z" fill="#A9CE9F"/>
          <path d="M88 95c14-23 24-44 35-70M117 111c20-20 42-36 68-49" fill="none" stroke="#24583A" stroke-width="2.6" stroke-linecap="round" opacity=".55"/>
          <circle cx="46" cy="47" r="7" fill="#E9B45C" opacity=".85"/>
          <circle cx="185" cy="40" r="4" fill="#F8E9C9" opacity=".7"/>
        </svg>
      </div>
      <div class="visual-pill visual-pill--top">${icon('qr')}<span>Scannen &amp; starten</span></div>
      <div class="visual-pill visual-pill--bottom">${icon('cloud-off')}<span>Geht auch offline</span></div>
    </div>
    <div class="login-copy">
      <p class="eyebrow">${expired ? 'Zugang abgelaufen' : 'Willkommen'}</p>
      <h1 class="display login-title">${expired ? 'Bitte QR-Code erneut scannen.' : 'Anlieferung in einer Minute erfasst.'}</h1>
      <p class="login-sub">${expired ? 'Dein bisheriger Zugang ist nicht mehr gültig. Deine Profile, Entwürfe und wartenden Anlieferungen bleiben gespeichert.' : 'Scanne den QR-Code vor Ort oder gib deinen Zugangscode ein. Danach wählst du die passende Anlieferung aus.'}</p>
    </div>
    <div class="login-card">
      <form id="loginForm" novalidate>
        <label class="field">
          <span class="field-label">Zugangscode</span>
          <div class="token-row">
            <input id="tokenInput" class="text-input token-input" name="token" type="text" value="${esc(state.loginValue || '')}" placeholder="Code eingeben" autocomplete="off" autocapitalize="characters" spellcheck="false" aria-label="Zugangscode">
            <button type="submit" class="btn btn-primary token-submit">${icon('chev-right')}<span>Weiter</span></button>
          </div>
        </label>
        ${state.loginError ? `<p class="form-message form-message--error" role="alert">${icon('alert')} ${esc(state.loginError)}</p>` : ''}
      </form>
      <div class="login-divider"><span>oder</span></div>
      <button type="button" class="btn btn-secondary btn-block" data-action="demo-login">${icon('qr')} Demo-Zugang verwenden</button>
      <p class="demo-note">Mock-Demo · aktueller Code: <code>${esc(token)}</code></p>
    </div>
    <p class="login-privacy">${icon('shield')} Deine Daten bleiben auf diesem Gerät.</p>
  </div>`;
}

function fieldHtml(draft, errors, key, label, options = {}) {
  const error = errors[key];
  const value = draft[key] ?? '';
  const optional = options.optional ? ' <em>optional</em>' : '';
  return `<label class="field${error ? ' has-error' : ''}">
    <span class="field-label">${esc(label)}${optional}</span>
    <input class="text-input" type="${options.type || 'text'}" data-profile-field="${key}" value="${esc(value)}"
      placeholder="${esc(options.placeholder || '')}"
      ${options.autocomplete ? `autocomplete="${options.autocomplete}"` : 'autocomplete="off"'}
      ${options.inputmode ? `inputmode="${options.inputmode}"` : ''}
      ${options.maxlength ? `maxlength="${options.maxlength}"` : ''}
      ${options.autocapitalize ? `autocapitalize="${options.autocapitalize}"` : ''}
      aria-invalid="${error ? 'true' : 'false'}">
    ${error ? `<span class="field-error">${esc(error)}</span>` : ''}
  </label>`;
}

function profileFieldsHtml() {
  const draft = state.profileDraft || emptyProfileDraft('private');
  const errors = state.profileErrors || {};
  const isCompany = draft.type === 'company';
  return `
    <div class="type-toggle" role="group" aria-label="Profilart">
      <button type="button" class="type-option${!isCompany ? ' is-active' : ''}" data-action="set-profile-type" data-type="private" aria-pressed="${!isCompany}">
        <span class="type-icon">${icon('user')}</span>
        <span class="type-text"><strong>Privatperson</strong><small>Name und Adresse</small></span>
        <span class="type-check">${!isCompany ? icon('check') : ''}</span>
      </button>
      <button type="button" class="type-option${isCompany ? ' is-active' : ''}" data-action="set-profile-type" data-type="company" aria-pressed="${isCompany}">
        <span class="type-icon">${icon('building')}</span>
        <span class="type-text"><strong>Firma</strong><small>Firmenname und Anschrift</small></span>
        <span class="type-check">${isCompany ? icon('check') : ''}</span>
      </button>
    </div>
    <div class="form-fields">
      ${
        isCompany
          ? `${fieldHtml(draft, errors, 'companyName', 'Firmenname', { autocomplete: 'organization', autocapitalize: 'words', maxlength: 100, placeholder: 'z. B. Mustermann GmbH' })}
             ${fieldHtml(draft, errors, 'contactName', 'Ansprechpartner:in', { optional: true, autocomplete: 'name', autocapitalize: 'words', maxlength: 80, placeholder: 'Vor- und Nachname' })}
             ${fieldHtml(draft, errors, 'vatId', 'UID', { optional: true, autocapitalize: 'characters', maxlength: 16, placeholder: 'ATU12345678' })}`
          : fieldHtml(draft, errors, 'name', 'Vor- und Nachname', { autocomplete: 'name', autocapitalize: 'words', maxlength: 80, placeholder: 'z. B. Max Mustermann' })
      }
      <div class="field-grid field-grid--street">
        ${fieldHtml(draft, errors, 'street', 'Straße', { autocomplete: 'address-line1', autocapitalize: 'words', maxlength: 80, placeholder: 'z. B. Musterstraße' })}
        ${fieldHtml(draft, errors, 'houseNumber', 'Hausnummer', { maxlength: 12, placeholder: 'z. B. 3' })}
      </div>
      <div class="field-grid field-grid--city">
        ${fieldHtml(draft, errors, 'postalCode', 'PLZ', { inputmode: 'numeric', autocomplete: 'postal-code', maxlength: 4, placeholder: '4331' })}
        ${fieldHtml(draft, errors, 'city', 'Ort', { autocomplete: 'address-level2', autocapitalize: 'words', maxlength: 60, placeholder: 'z. B. Naarn' })}
      </div>
    </div>`;
}

function viewOnboarding() {
  if (!state.profileDraft) startOnboardingProfile();
  return `<div class="onboarding-screen">
    <header class="form-topbar">
      <span class="brand-mini">${brandMark()}<span>Kompost</span></span>
      <span class="step-label">Schritt 2 von 2</span>
    </header>
    <div class="onboarding-copy">
      <p class="eyebrow">Fast geschafft</p>
      <h1 class="display page-title">Deine Kontaktdaten</h1>
      <p class="page-sub">Diese Angaben brauchen wir für den Lieferschein. Sie bleiben auf deinem Gerät und werden nur beim Absenden einer Anlieferung übermittelt.</p>
    </div>
    <form id="onboardingProfileForm" class="profile-form card" novalidate>
      ${profileFieldsHtml()}
      <button type="submit" class="btn btn-primary btn-block btn-lg">${icon('check')} Profil speichern</button>
    </form>
    <div class="info-strip">${icon('shield')}<div><strong>Nur lokal gespeichert.</strong> Du kannst deine Daten jederzeit unter „Profil“ ändern oder löschen.</div></div>
  </div>`;
}

function formCardHtml(form) {
  if (form.kind === 'paid') {
    return `<button type="button" class="form-card form-card--paid" data-action="open-form" data-form-id="${form.id}">
      <span class="paid-orbit paid-orbit--one" aria-hidden="true"></span>
      <span class="paid-orbit paid-orbit--two" aria-hidden="true"></span>
      <span class="paid-icon" aria-hidden="true">${itemArt('coarse')}</span>
      <span class="card-kicker">${icon('truck')} Kostenpflichtig</span>
      <span class="card-title">Kostenpflichtige Anlieferung</span>
      <span class="card-sub">Für größere Mengen über 5 m³ – Feines &amp; grobes Material, Wurzelstöcke.</span>
      <span class="card-foot">
        <span class="pill">Über 5 m³</span>
        <span class="card-arrow">${icon('chev-right')}</span>
      </span>
    </button>`;
  }
  return `<button type="button" class="form-card form-card--${form.accent}" data-action="open-form" data-form-id="${form.id}">
    <span class="card-accent-glow" aria-hidden="true"></span>
    <img class="card-crest" src="${form.crest}" alt="${esc(form.crestAlt)}" width="58" height="73">
    <span class="card-kicker">${esc(form.eyebrow)}</span>
    <span class="card-title">${esc(form.title)}</span>
    <span class="card-sub">${esc(form.subtitle)}</span>
    <span class="card-foot">
      <span class="pill">${icon('leaf')} ${form.items.length} Behälterarten</span>
      <span class="card-arrow">${icon('chev-right')}</span>
    </span>
  </button>`;
}

function homeBannerHtml() {
  const counts = getCounts();
  if (!state.online) {
    const pendingText = counts.pending > 0
      ? ` ${counts.pending} ${plural(counts.pending, 'Anlieferung wartet', 'Anlieferungen warten')} auf die Übertragung.`
      : '';
    return `<div class="notice notice--info">
      <span class="notice-icon">${icon('cloud-off')}</span>
      <div><strong>Du bist offline.</strong>${pendingText} Wir senden automatisch, sobald du wieder online bist.</div>
    </div>`;
  }
  if (counts.pending > 0) {
    const text = state.flushing
      ? `${counts.pending} ${plural(counts.pending, 'Anlieferung wird', 'Anlieferungen werden')} gerade übertragen …`
      : `${counts.pending} ${plural(counts.pending, 'Anlieferung wartet', 'Anlieferungen warten')} auf die Übertragung.`;
    return `<div class="notice notice--warn">
      <span class="notice-icon">${icon('clock')}</span>
      <div class="notice-grow"><strong>${text}</strong></div>
      ${state.flushing ? `<span class="spinner spinner--dark"></span>` : `<button type="button" class="notice-btn" data-action="flush-queue">Jetzt senden</button>`}
    </div>`;
  }
  return '';
}

function viewHome() {
  const profile = activeProfile();
  if (!profile) return '';
  return `<div class="home-screen">
    <header class="home-top">
      ${brandHeader()}
      <button type="button" class="profile-chip" data-action="open-profile-sheet" aria-label="Profil wechseln: ${esc(profileLabel(profile))}">
        <span class="avatar avatar--${profile.type}">${icon(profile.type === 'company' ? 'building' : 'user')}</span>
        <span class="profile-chip-text"><strong>${esc(profileLabel(profile))}</strong><small>${profile.type === 'company' ? 'Firma' : 'Privat'}</small></span>
        ${icon('chev-down', 'profile-chip-chev')}
      </button>
    </header>
    <section class="hero">
      <p class="eyebrow">${icon('leaf')} Anlieferung erfassen</p>
      <h1 class="display hero-title">Was bringst du heute?</h1>
      <p class="hero-sub">Wähle die passende Anlieferung – die Mengen erfassen wir in wenigen Schritten.</p>
    </section>
    ${homeBannerHtml()}
    <div class="section-head">
      <h2 class="section-title">Anlieferung wählen</h2>
      <span class="section-meta">${FORM_ORDER.length} Möglichkeiten</span>
    </div>
    <div class="form-cards">${FORM_ORDER.map((id) => formCardHtml(FORMS[id])).join('')}</div>
    <div class="info-strip">${icon('shield')}<div><strong>Deine Daten bleiben bei dir.</strong> Profil und Verlauf werden nur auf diesem Gerät gespeichert.</div></div>
  </div>`;
}

function profileContextCard(profile) {
  return `<div class="context-card">
    <span class="avatar avatar--${profile.type}">${icon(profile.type === 'company' ? 'building' : 'user')}</span>
    <div class="context-info">
      <span class="context-label">Anlieferung für ${profile.type === 'company' ? 'Firma' : 'Privat'}</span>
      <strong class="context-name">${esc(profileLabel(profile))}</strong>
      <span class="context-sub">${esc(profileAddressLine(profile))}</span>
    </div>
    <button type="button" class="context-switch" data-action="open-profile-sheet">Wechseln</button>
  </div>`;
}

function formHeroHtml(form, profile) {
  const title = form.kind === 'paid' ? 'Kostenpflichtige Anlieferung' : form.eyebrow;
  const heading = form.kind === 'paid' ? 'Über 5 m³' : form.title;
  if (form.kind === 'paid') {
    return `<section class="form-hero form-hero--paid">
      <span class="form-hero-orbit" aria-hidden="true"></span>
      <p class="form-hero-kicker">${icon('truck')} ${esc(title)}</p>
      <h1 class="display form-hero-title">${esc(heading)}</h1>
      <p class="form-hero-text">${esc(form.description)}</p>
    </section>`;
  }
  return `<section class="form-hero form-hero--${form.accent}">
    <img class="form-hero-crest" src="${form.crest}" alt="${esc(form.crestAlt)}" width="72" height="91">
    <p class="form-hero-kicker">${esc(form.eyebrow)}</p>
    <h1 class="display form-hero-title">${esc(form.title)}</h1>
    <p class="form-hero-text">${esc(form.description)}</p>
    <span class="form-hero-pill">${icon('leaf')} Bis zu ${fmtM3(form.limit)} kostenlos</span>
  </section>`;
}

function freeItemRow(form, item) {
  const qty = getDraftQuantity(state.activeForm, item.id);
  return `<div class="item-card">
    <span class="item-art">${itemArt(item.icon)}</span>
    <div class="item-info">
      <span class="item-name">${esc(item.name)}</span>
      <span class="item-detail">${esc(item.detail)}</span>
    </div>
    <div class="stepper" role="group" aria-label="${esc(item.name)}">
      <button type="button" class="step-btn step-btn--minus" data-action="qty-dec" data-item-id="${esc(item.id)}" aria-label="${esc(item.name)} verringern" ${qty <= 0 ? 'disabled' : ''}>${icon('minus')}</button>
      <span class="step-value" data-step-value="${esc(item.id)}" aria-live="polite">${qty}</span>
      <button type="button" class="step-btn step-btn--plus" data-action="qty-inc" data-item-id="${esc(item.id)}" aria-label="${esc(item.name)} erhöhen" ${qty >= 99 ? 'disabled' : ''}>${icon('plus')}</button>
    </div>
  </div>`;
}

function paidFieldRow(field) {
  const value = state.activeForm?.fields?.[field.key] ?? '';
  return `<div class="item-card item-card--paid">
    <span class="item-art${field.unit === 'm3' ? ' item-art--paid' : ''}">${itemArt(field.icon)}</span>
    <div class="item-info">
      <label class="item-name" for="paid-${field.key}">${esc(field.name)}</label>
      <span class="item-detail item-detail--clamp">${esc(field.detail)}</span>
    </div>
    <div class="amount-field">
      <input id="paid-${field.key}" class="amount-input" type="text" inputmode="${field.unit === 'm3' ? 'decimal' : 'numeric'}" data-paid-field="${field.key}" value="${esc(value)}" placeholder="${esc(field.placeholder || '0')}" autocomplete="off" aria-label="${esc(field.name)} in ${field.unit === 'm3' ? 'Kubikmeter' : 'Stück'}">
      <span class="amount-unit">${field.unit === 'm3' ? 'm³' : 'Stk.'}</span>
    </div>
  </div>`;
}

function viewForm() {
  const form = getForm(state.formId);
  const draft = state.activeForm;
  const profile = getProfile(draft?.profileId) || activeProfile();
  if (!form || !draft || !profile) return '';
  const isFree = form.kind === 'free';
  const total = isFree ? freeTotalVolume(form, draft) : 0;
  const limit = form.limit || 5;
  const over = isFree && total > limit + 1e-9;
  const accent = form.accent;

  const freeBody = isFree
    ? `<div class="section-head section-head--form">
        <h2 class="section-title">Was bringst du?</h2>
        <span class="section-meta">Mengen in Stück</span>
      </div>
      <div class="item-list">${form.items.map((item) => freeItemRow(form, item)).join('')}</div>
      <div class="total-card${over ? ' is-over' : ''}">
        <div class="total-row">
          <div><span class="total-label">Gesamtmenge</span><span class="total-note">geschätzt aus den Behältergrößen</span></div>
          <span class="total-value" id="freeTotalValue">${fmtNumber(total, { maximumFractionDigits: 2 })}<small> m³</small></span>
        </div>
        <div class="meter" aria-hidden="true"><div class="meter-fill${over ? ' is-over' : ''}" id="freeMeterFill" style="width:${Math.min(100, (total / limit) * 100)}%"></div></div>
        <p class="total-hint" id="freeTotalHint">${
          over
            ? `${fmtM3(total - limit)} über der kostenlosen Grenze`
            : Math.abs(total - limit) < 1e-9 && total > 0
              ? 'Grenze von 5 m³ erreicht'
              : total > 0
                ? `Noch ${fmtM3(limit - total)} bis zur kostenlosen Grenze`
                : `Bis zu ${fmtM3(limit)} kostenlos`
        }</p>
      </div>
      <div class="notice notice--warn over-limit" id="overLimitNotice" ${over ? '' : 'hidden'}>
        <span class="notice-icon">${icon('alert')}</span>
        <div class="notice-grow"><strong>Mehr als ${fmtM3(limit)}.</strong> Bitte nutze dafür die kostenpflichtige Anlieferung.</div>
        <button type="button" class="notice-btn notice-btn--solid" data-action="open-form" data-form-id="kostenpflichtig">Wechseln</button>
      </div>`
    : `<div class="section-head section-head--form">
        <h2 class="section-title">Mengen erfassen</h2>
        <span class="section-meta">in m³ bzw. Stück</span>
      </div>
      <div class="item-list">${form.fields.map(paidFieldRow).join('')}</div>
      <div class="field field--site">
        <label class="field-label" for="constructionSite">Baustelle <em>erforderlich</em></label>
        <input id="constructionSite" class="text-input" type="text" data-field="constructionSite" value="${esc(draft.fields.constructionSite || '')}" placeholder="z. B. Musterstraße 12, 4320 Perg" autocomplete="off" maxlength="120">
        <span class="field-help">Wohin wird das Material geliefert?</span>
      </div>
      <div class="info-strip info-strip--compact">${icon('info')}<div>Die Abrechnung erfolgt nach der Anlieferung. Du erhältst keine Zahlung in der App.</div></div>`;

  return `<div class="form-screen form-screen--${accent}">
    <header class="form-topbar">
      <button type="button" class="icon-btn" data-action="form-back" aria-label="Zurück zur Auswahl">${icon('arrow-left')}</button>
      <span class="form-topbar-title">${esc(form.kind === 'paid' ? 'Kostenpflichtig' : form.shortTitle)}</span>
      <span class="form-topbar-spacer"></span>
    </header>
    <form id="deliveryForm" novalidate>
      ${formHeroHtml(form, profile)}
      <div class="context-wrap">${profileContextCard(profile)}</div>
      ${freeBody}
      <label class="confirm-row">
        <input type="checkbox" data-change="confirm" ${draft.confirmed ? 'checked' : ''}>
        <span class="checkbox" aria-hidden="true">${icon('check')}</span>
        <span class="confirm-text"><strong>Hiermit bestätige ich die Mengenangabe.</strong><small>Die Angaben werden mit deinem Profil übermittelt.</small></span>
      </label>
      <p class="form-date-note">${icon('clock')} Datum wird beim Absenden automatisch gesetzt.</p>
      <div class="action-bar">
        <button type="submit" id="deliverySubmit" class="btn btn-primary btn-block btn-lg" ${state.submitting ? 'disabled' : ''}>${icon('send')} Anlieferung absenden</button>
        <p class="action-hint" id="deliveryHint"></p>
      </div>
    </form>
  </div>`;
}

function statusPillHtml(sub) {
  if (sub.status === 'sent') return `<span class="status-pill status-pill--sent">${icon('check')} Gesendet</span>`;
  if (sub.status === 'failed') return `<span class="status-pill status-pill--failed">${icon('alert')} Fehler</span>`;
  if (state.flushing && state.flushingId === sub.id) {
    return `<span class="status-pill status-pill--sending"><span class="spinner spinner--tiny"></span> Sendet …</span>`;
  }
  return `<span class="status-pill status-pill--pending">${icon('clock')} Wartend</span>`;
}

function historyCardHtml(sub) {
  const thumb = sub.crest
    ? `<img src="${esc(sub.crest)}" alt="" width="34" height="43">`
    : icon('truck');
  return `<button type="button" class="history-card" data-action="open-detail" data-id="${esc(sub.id)}">
    <span class="history-thumb history-thumb--${esc(sub.accent || 'paid')}">${thumb}</span>
    <span class="history-main">
      <span class="history-top"><strong class="history-title">${esc(sub.listTitle || sub.formTitle)}</strong>${statusPillHtml(sub)}</span>
      <span class="history-items">${esc(summarizeItems(sub.items))}</span>
      <span class="history-meta"><span>${esc(fmtDate(sub.createdAt))}</span><span class="meta-dot">·</span><span class="history-profile">${esc(sub.profileLabel)}</span></span>
    </span>
    <span class="history-chev">${icon('chev-right')}</span>
  </button>`;
}

function viewHistory() {
  const filter = state.historyFilter || 'all';
  const counts = getCounts();
  const filters = [
    { id: 'all', label: 'Alle' },
    { id: 'sent', label: 'Gesendet' },
    { id: 'pending', label: 'Wartend' },
    { id: 'failed', label: 'Fehler' }
  ];
  const filtered = state.submissions.filter((sub) => filter === 'all' || sub.status === filter);
  const filterHtml = filters
    .map(
      (item) =>
        `<button type="button" class="filter-chip${filter === item.id ? ' is-active' : ''}" data-action="filter-history" data-filter="${item.id}" aria-pressed="${filter === item.id}">${item.label}<span>${counts[item.id]}</span></button>`
    )
    .join('');

  let listHtml = '';
  if (filtered.length > 0) {
    listHtml = `<div class="history-list">${filtered.map(historyCardHtml).join('')}</div>`;
  } else if (state.submissions.length === 0) {
    listHtml = `<div class="empty-state">
      <span class="empty-art">${icon('truck')}</span>
      <h2 class="display">Noch keine Anlieferungen</h2>
      <p>Sobald du eine Anlieferung erfasst, findest du sie hier – auch offline gespeicherte Einträge.</p>
      <button type="button" class="btn btn-primary" data-action="nav" data-tab="home">${icon('plus')} Erste Anlieferung erfassen</button>
    </div>`;
  } else {
    const label = filters.find((item) => item.id === filter)?.label || '';
    listHtml = `<div class="empty-state empty-state--small">
      <span class="empty-art empty-art--small">${icon('history')}</span>
      <h2 class="display">Keine Einträge unter „${esc(label)}“</h2>
      <p>Wechsle den Filter, um deine anderen Anlieferungen zu sehen.</p>
      <button type="button" class="btn btn-secondary" data-action="filter-history" data-filter="all">Alle anzeigen</button>
    </div>`;
  }

  return `<div class="history-screen">
    <header class="subpage-head">
      <p class="eyebrow">Deine Anlieferungen</p>
      <h1 class="display page-title">Verlauf</h1>
      <p class="page-sub">Alle Formulare bleiben auf diesem Gerät gespeichert – gesendet, wartend oder fehlgeschlagen.</p>
    </header>
    ${!state.online ? `<div class="notice notice--info notice--compact"><span class="notice-icon">${icon('cloud-off')}</span><div><strong>Du bist offline.</strong> Wartende Einträge werden automatisch gesendet, sobald du wieder online bist.</div></div>` : ''}
    <div class="filter-row" role="group" aria-label="Verlauf filtern">${filterHtml}</div>
    ${listHtml}
  </div>`;
}

function detailStatusHtml(sub) {
  const isSending = sub.status === 'pending' && state.flushing && state.flushingId === sub.id;
  if (sub.status === 'sent') {
    return `<section class="status-hero status-hero--sent">
      <div class="status-hero-top">
        <span class="status-icon status-icon--sent">${icon('check')}</span>
        <div><p class="eyebrow">Erfolgreich</p><h2 class="display status-title">Anlieferung übermittelt</h2></div>
      </div>
      <p class="status-text">Empfangen am ${esc(fmtDate(sub.receivedAt))}.</p>
      <div class="reference-box"><span>Referenznummer</span><strong>${esc(sub.reference || '–')}</strong></div>
    </section>`;
  }
  if (sub.status === 'failed') {
    return `<section class="status-hero status-hero--failed">
      <div class="status-hero-top">
        <span class="status-icon status-icon--failed">${icon('alert')}</span>
        <div><p class="eyebrow">Nicht übermittelt</p><h2 class="display status-title">Übertragung fehlgeschlagen</h2></div>
      </div>
      <p class="status-text">${esc(sub.error || 'Die Anlieferung wurde vom Server abgelehnt.')}</p>
      <button type="button" class="btn btn-primary btn-block" data-action="edit-failed" data-id="${esc(sub.id)}">${icon('edit')} Bearbeiten &amp; erneut senden</button>
    </section>`;
  }
  if (isSending) {
    return `<section class="status-hero status-hero--pending">
      <div class="status-hero-top">
        <span class="status-icon status-icon--pending"><span class="spinner spinner--dark"></span></span>
        <div><p class="eyebrow">Einen Moment</p><h2 class="display status-title">Wird gesendet …</h2></div>
      </div>
      <p class="status-text">Die Anlieferung wird gerade übermittelt.</p>
    </section>`;
  }
  const text = state.online
    ? 'Die Anlieferung ist auf diesem Gerät gespeichert und noch nicht übermittelt.'
    : 'Keine Verbindung. Wir senden automatisch, sobald du wieder online bist.';
  return `<section class="status-hero status-hero--pending">
    <div class="status-hero-top">
      <span class="status-icon status-icon--pending">${icon('clock')}</span>
      <div><p class="eyebrow">${state.online ? 'Noch offen' : 'Offline gespeichert'}</p><h2 class="display status-title">Wartet auf Übertragung</h2></div>
    </div>
    <p class="status-text">${text}</p>
    ${
      state.online
        ? `<button type="button" class="btn btn-secondary btn-block" data-action="flush-queue" ${state.flushing ? 'disabled' : ''}>${state.flushing ? '<span class="spinner spinner--dark spinner--tiny"></span> Übertragung läuft …' : `${icon('send')} Jetzt senden`}</button>`
        : ''
    }
  </section>`;
}

function detailCustomerHtml(sub) {
  const customer = sub.customer || {};
  const address = customer.address || {};
  const lines = [];
  if (customer.type === 'company') {
    if (customer.contactName) lines.push(`<span>${esc(customer.contactName)}</span>`);
    if (customer.vatId) lines.push(`<span>UID ${esc(customer.vatId)}</span>`);
  }
  lines.push(`<span>${esc(address.street || '')} ${esc(address.houseNumber || '')}</span>`);
  lines.push(`<span>${esc(address.postalCode || '')} ${esc(address.city || '')}</span>`);
  return `<div class="receipt-section">
    <span class="receipt-label">Anlieferung für</span>
    <div class="receipt-person">
      <span class="avatar avatar--${esc(sub.profileType)}">${icon(sub.profileType === 'company' ? 'building' : 'user')}</span>
      <div class="receipt-person-text">
        <strong>${esc(customer.type === 'company' ? customer.companyName : customer.name)}</strong>
        ${lines.join('')}
      </div>
    </div>
  </div>`;
}

function detailItemsHtml(sub) {
  const rows = sub.items
    .map((item) => {
      const qty = item.unit === 'stk' && item.volume !== undefined ? `${fmtNumber(item.quantity)}×` : formatQuantity(item);
      return `<div class="receipt-item">
        <span class="receipt-qty">${esc(qty)}</span>
        <span class="receipt-item-text"><strong>${esc(item.name)}</strong>${item.detail ? `<small>${esc(item.detail)}</small>` : ''}</span>
      </div>`;
    })
    .join('');
  const total =
    sub.totalVolume != null
      ? `<div class="receipt-total"><span>Gesamtmenge</span><strong>${esc(fmtM3(sub.totalVolume))}</strong></div>`
      : '';
  return `<div class="receipt-section">
    <span class="receipt-label">Positionen</span>
    <div class="receipt-items">${rows}</div>
    ${total}
  </div>`;
}

function viewDetail() {
  const sub = state.submissions.find((item) => item.id === state.detailId);
  if (!sub) return '';
  const thumb = sub.crest ? `<img src="${esc(sub.crest)}" alt="" width="34" height="43">` : icon('truck');
  const site = sub.customer?.constructionSite;
  const deleteDisabled = state.flushing && state.flushingId === sub.id;
  return `<div class="detail-screen">
    <header class="form-topbar">
      <button type="button" class="icon-btn" data-action="detail-back" aria-label="Zurück zum Verlauf">${icon('arrow-left')}</button>
      <span class="form-topbar-title">Anlieferung</span>
      <span class="form-topbar-spacer"></span>
    </header>
    ${detailStatusHtml(sub)}
    <article class="receipt-card">
      <header class="receipt-head">
        <span class="history-thumb history-thumb--${esc(sub.accent || 'paid')}">${thumb}</span>
        <div class="receipt-head-text">
          <p class="eyebrow">${esc(sub.formSubtitle || '')}</p>
          <h2 class="display receipt-title">${esc(sub.formTitle)}</h2>
        </div>
      </header>
      <div class="receipt-meta">
        <span class="receipt-profile-tag">${icon(sub.profileType === 'company' ? 'building' : 'user')} ${esc(sub.profileLabel)}</span>
        <span class="receipt-date">${icon('clock')} ${esc(fmtDate(sub.createdAt))}</span>
      </div>
      ${detailCustomerHtml(sub)}
      ${site ? `<div class="receipt-section"><span class="receipt-label">Baustelle</span><p class="receipt-site">${esc(site)}</p></div>` : ''}
      ${detailItemsHtml(sub)}
      <div class="receipt-confirmed">${icon('check')} Mengenangabe bestätigt</div>
    </article>
    <div class="detail-actions">
      <button type="button" class="btn btn-ghost btn-block btn-danger-text" data-action="delete-submission" data-id="${esc(sub.id)}" ${deleteDisabled ? 'disabled' : ''}>${icon('trash')} Eintrag löschen</button>
    </div>
  </div>`;
}

function viewProfile() {
  const profileRows = state.profiles
    .map((profile) => {
      const active = profile.id === state.activeProfileId;
      return `<div class="data-profile${active ? ' is-active' : ''}">
        <button type="button" class="data-profile-main" data-action="pick-profile" data-profile-id="${esc(profile.id)}" aria-label="${active ? 'Aktives Profil' : 'Als aktives Profil verwenden'}: ${esc(profileLabel(profile))}">
          <span class="avatar avatar--${profile.type}">${icon(profile.type === 'company' ? 'building' : 'user')}</span>
          <span class="data-profile-text">
            <small>${profile.type === 'company' ? 'Firma' : 'Privat'}</small>
            <strong>${esc(profileLabel(profile))}</strong>
            <span>${esc(profileAddressLine(profile))}</span>
          </span>
          ${active ? `<span class="active-tag">${icon('check')} Aktiv</span>` : ''}
        </button>
        <button type="button" class="icon-btn data-profile-edit" data-action="edit-profile" data-profile-id="${esc(profile.id)}" aria-label="Profil ${esc(profileLabel(profile))} bearbeiten">${icon('edit')}</button>
      </div>`;
    })
    .join('');

  const counts = getCounts();
  const hasClearable = counts.sent + counts.failed > 0;
  return `<div class="profile-screen">
    <header class="subpage-head">
      <p class="eyebrow">Profil &amp; Einstellungen</p>
      <h1 class="display page-title">Meine Daten</h1>
      <p class="page-sub">Profile, Zugang und lokale Daten verwalten. Alles bleibt auf diesem Gerät.</p>
    </header>

    <div class="section-head section-head--tight">
      <h2 class="section-title">Profile</h2>
      <span class="section-meta">${state.profiles.length} ${plural(state.profiles.length, 'Profil', 'Profile')}</span>
    </div>
    <div class="data-profile-list">${profileRows}</div>
    <button type="button" class="btn btn-secondary btn-block add-profile-btn" data-action="add-profile">${icon('plus')} Profil hinzufügen</button>

    <div class="section-head section-head--tight">
      <h2 class="section-title">Zugang</h2>
    </div>
    <div class="card access-card">
      <div class="access-info">
        <span class="access-icon">${icon('shield')}</span>
        <div><strong>Zugang aktiv</strong><span>Mit diesem Gerät verbunden. Bei einem neuen QR-Code wird der Zugang ersetzt.</span></div>
      </div>
      <button type="button" class="btn btn-secondary btn-block" data-action="logout">${icon('plug')} Zugang entfernen</button>
    </div>

    <div class="section-head section-head--tight">
      <h2 class="section-title">Lokale Daten</h2>
    </div>
    <div class="card settings-card">
      <div class="settings-row">
        <div><strong>Verlauf</strong><span>${counts.all} ${plural(counts.all, 'Eintrag', 'Einträge')} auf diesem Gerät${counts.pending ? `, davon ${counts.pending} wartend` : ''}</span></div>
        <button type="button" class="btn btn-ghost btn-sm" data-action="clear-history" ${hasClearable ? '' : 'disabled'}>Leeren</button>
      </div>
      <div class="settings-divider"></div>
      <div class="settings-row">
        <div><strong>Alle lokalen Daten löschen</strong><span>Profile, Entwürfe, Warteschlange und Verlauf</span></div>
        <button type="button" class="btn btn-ghost btn-sm btn-danger-text" data-action="clear-all">Löschen</button>
      </div>
    </div>

    <div class="section-head section-head--tight">
      <h2 class="section-title">Mock-API</h2>
      <span class="mock-tag">Demo</span>
    </div>
    <div class="card mock-card">
      <p class="mock-copy">Die App läuft mit einer simulierten API. Zugangscodes, Token-Rotation und Übertragung werden nur lokal auf diesem Gerät simuliert.</p>
      <div class="mock-token-row">
        <div><span class="mock-label">Aktueller Demo-Code</span><code>${esc(state.mock.token)}</code></div>
        <button type="button" class="icon-btn" data-action="mock-copy-token" aria-label="Demo-Code kopieren">${icon('copy')}</button>
      </div>
      <div class="switch-row">
        <div><strong>Offline simulieren</strong><span>Warteschlange und automatischer Versand</span></div>
        <label class="switch"><input type="checkbox" data-change="mock-offline" ${state.mock.offline ? 'checked' : ''} aria-label="Offline simulieren"><span class="switch-track"></span></label>
      </div>
      <div class="switch-row">
        <div><strong>Nächste Sendung ablehnen</strong><span>Fehlerzustand und Bearbeiten testen</span></div>
        <label class="switch"><input type="checkbox" data-change="mock-reject" ${state.mock.rejectNext ? 'checked' : ''} aria-label="Nächste Sendung ablehnen"><span class="switch-track"></span></label>
      </div>
      <div class="mock-actions">
        <button type="button" class="btn btn-secondary btn-sm" data-action="mock-rotate">${icon('refresh')} Token rotieren</button>
        <button type="button" class="btn btn-ghost btn-sm" data-action="mock-reset">Demo zurücksetzen</button>
      </div>
    </div>

    <footer class="profile-footer">
      <button type="button" class="footer-link" data-action="info-open">${icon('info')} Quellen &amp; Hinweise</button>
      <span>Version 0.1 · Mock</span>
    </footer>
  </div>`;
}

/* -------------------------------------------------------------------------- */
/* Mock actions                                                               */
/* -------------------------------------------------------------------------- */

async function rotateMockToken() {
  const newToken = api.mock.rotateToken();
  state.mock.token = newToken;
  refreshDynamic();
  showToast('Neuer Demo-Code erzeugt – der bisherige Token ist ungültig.', 'info');
  if (isAppOnline()) {
    await validateAndFlush();
  } else {
    showToast('Token rotiert. Beim nächsten Online-Check musst du dich neu verbinden.', 'info');
  }
}

async function copyMockToken() {
  try {
    await navigator.clipboard.writeText(state.mock.token);
    showToast('Demo-Code kopiert', 'success');
  } catch (error) {
    showToast(`Demo-Code: ${state.mock.token}`, 'info');
  }
}

/* -------------------------------------------------------------------------- */
/* Events                                                                     */
/* -------------------------------------------------------------------------- */

function onClick(event) {
  const target = event.target.closest('[data-action]');
  if (!target) return;
  const action = target.dataset.action;

  switch (action) {
    case 'nav':
      switchTab(target.dataset.tab);
      break;
    case 'open-form':
      event.preventDefault();
      if (target.dataset.formId) {
        if (state.activeForm) {
          state.drafts[state.activeForm.formId] = state.activeForm;
          saveDraftsNow();
        }
        openForm(target.dataset.formId, { historyMode: 'push' });
      }
      break;
    case 'form-back':
      event.preventDefault();
      leaveForm();
      break;
    case 'qty-dec':
      changeQuantity(target.dataset.itemId, -1);
      break;
    case 'qty-inc':
      changeQuantity(target.dataset.itemId, 1);
      break;
    case 'open-profile-sheet':
      openProfilePicker();
      break;
    case 'close-sheet':
      closeSheet();
      break;
    case 'pick-profile':
      pickProfile(target.dataset.profileId);
      break;
    case 'add-profile':
      openProfileEditor(null, 'picker');
      break;
    case 'edit-profile':
      openProfileEditor(target.dataset.profileId, state.sheet?.type === 'profilePicker' ? 'picker' : 'profile');
      break;
    case 'delete-profile':
      requestDeleteProfile(target.dataset.profileId);
      break;
    case 'set-profile-type':
      setProfileType(target.dataset.type);
      break;
    case 'filter-history':
      state.historyFilter = target.dataset.filter || 'all';
      renderView({ preserveScroll: true });
      break;
    case 'open-detail':
      openDetail(target.dataset.id, { historyMode: 'push' });
      break;
    case 'detail-back':
      backToHistoryFromDetail();
      break;
    case 'flush-queue':
      if (!isAppOnline()) showToast('Du bist offline – wir senden automatisch, sobald du wieder online bist.', 'info');
      else flushQueue({ manual: true });
      break;
    case 'edit-failed':
      editFailedSubmission(target.dataset.id);
      break;
    case 'delete-submission':
      requestDeleteSubmission(target.dataset.id);
      break;
    case 'logout':
      showLogoutConfirm();
      break;
    case 'clear-history':
      showClearHistoryConfirm();
      break;
    case 'clear-all':
      showClearAllConfirm();
      break;
    case 'info-open':
      openInfoSheet();
      break;
    case 'mock-rotate':
      rotateMockToken();
      break;
    case 'mock-reset':
      showResetDemoConfirm();
      break;
    case 'mock-copy-token':
      copyMockToken();
      break;
    case 'demo-login':
      event.preventDefault();
      attemptLogin(api.mock.activeToken(), { source: 'demo' });
      break;
    case 'confirm-cancel':
      closeSheet();
      break;
    case 'confirm-accept': {
      const confirm = state.pendingConfirm;
      state.sheet = null;
      state.pendingConfirm = null;
      renderSheet();
      if (confirm?.onConfirm) {
        Promise.resolve()
          .then(confirm.onConfirm)
          .catch(() => showToast('Aktion fehlgeschlagen. Bitte versuche es erneut.', 'error'));
      }
      break;
    }
    default:
      break;
  }
}

function clearProfileFieldError(input, key) {
  if (!state.profileErrors[key]) return;
  delete state.profileErrors[key];
  const field = input.closest('.field');
  if (field) {
    field.classList.remove('has-error');
    field.querySelector('.field-error')?.remove();
    input.setAttribute('aria-invalid', 'false');
  }
}

function onInput(event) {
  const el = event.target;
  if (!(el instanceof HTMLElement)) return;

  if (el.id === 'tokenInput') {
    state.loginValue = el.value;
    return;
  }

  if (el.dataset.profileField) {
    if (!state.profileDraft) return;
    state.profileDraft[el.dataset.profileField] = el.value;
    clearProfileFieldError(el, el.dataset.profileField);
    return;
  }

  if (!state.activeForm) return;
  const form = state.activeForm;

  if (el.dataset.field === 'constructionSite') {
    form.fields.constructionSite = el.value;
    persistActiveForm();
    updateSubmitState();
    return;
  }

  if (el.dataset.paidField) {
    const key = el.dataset.paidField;
    const field = getForm(form.formId)?.fields?.find((item) => item.key === key);
    if (!field) return;
    const sanitized = sanitizePaidValue(field.unit, el.value);
    if (el.value !== sanitized) el.value = sanitized;
    form.fields[key] = sanitized;
    persistActiveForm();
    updateSubmitState();
  }
}

function onChange(event) {
  const el = event.target;
  if (!(el instanceof HTMLInputElement)) return;

  if (el.dataset.change === 'confirm') {
    if (!state.activeForm) return;
    state.activeForm.confirmed = el.checked;
    persistActiveForm();
    updateSubmitState();
    return;
  }

  if (el.dataset.change === 'mock-offline') {
    setMockOffline(el.checked);
    state.mock.offline = el.checked;
    handleNetworkChange();
    showToast(el.checked ? 'Offline-Modus aktiv – Anlieferungen werden gespeichert.' : 'Wieder online – wartende Anlieferungen werden gesendet.', 'info');
    return;
  }

  if (el.dataset.change === 'mock-reject') {
    setRejectNext(el.checked);
    state.mock.rejectNext = el.checked;
    showToast(el.checked ? 'Die nächste Sendung wird abgelehnt.' : 'Ablehnen deaktiviert.', 'info');
  }
}

function onSubmit(event) {
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;
  event.preventDefault();
  if (form.id === 'loginForm') {
    const input = form.querySelector('#tokenInput');
    attemptLogin(input?.value || state.loginValue || '', { source: 'manual' });
  } else if (form.id === 'deliveryForm') {
    submitActiveForm();
  } else if (form.id === 'onboardingProfileForm' || form.id === 'profileEditorForm') {
    saveProfileFromDraft();
  }
}

function onKeydown(event) {
  if (event.key === 'Escape' && state.sheet) {
    closeSheet();
  }
}

function handlePopState(event) {
  const snapshot = event.state;
  if (!snapshot || !snapshot.kompost) return;
  if (!state.access?.valid) {
    if (state.view !== 'login') {
      showLogin({ context: state.returnAfterLogin ? 'expired' : 'welcome', error: '', historyMode: 'replace' });
    }
    return;
  }
  const view = snapshot.view;
  if (view === 'form' && snapshot.formId && FORMS[snapshot.formId] && state.profiles.length) {
    openForm(snapshot.formId, { historyMode: 'none' });
    return;
  }
  if (view === 'detail' && snapshot.detailId && state.submissions.some((sub) => sub.id === snapshot.detailId)) {
    openDetail(snapshot.detailId, { historyMode: 'none' });
    return;
  }
  if (view === 'onboardingProfile' && state.profiles.length === 0) {
    showMain('onboardingProfile', { historyMode: 'none' });
    return;
  }
  if (['home', 'history', 'profile'].includes(view)) {
    if (view === 'home' && state.profiles.length === 0) {
      showMain('onboardingProfile', { historyMode: 'replace' });
      return;
    }
    showMain(view, { historyMode: 'none' });
    return;
  }
  showMain(state.profiles.length ? 'home' : 'onboardingProfile', { historyMode: 'replace' });
}

function bindEvents() {
  document.addEventListener('click', onClick);
  document.addEventListener('input', onInput);
  document.addEventListener('change', onChange);
  document.addEventListener('submit', onSubmit);
  document.addEventListener('keydown', onKeydown);
  window.addEventListener('popstate', handlePopState);
  window.addEventListener('online', handleNetworkChange);
  window.addEventListener('offline', handleNetworkChange);
  window.addEventListener('kompost:networkchange', handleNetworkChange);
  window.addEventListener('pagehide', () => {
    if (Object.keys(state.drafts).length > 0 || state.activeForm) {
      if (state.activeForm) state.drafts[state.activeForm.formId] = state.activeForm;
      db.kvSet('drafts', state.drafts).catch(() => {});
    }
  });
}

/* -------------------------------------------------------------------------- */
/* Boot                                                                       */
/* -------------------------------------------------------------------------- */

async function boot() {
  bindEvents();
  const urlToken = extractTokenFromUrl();
  try {
    await loadLocalData();
  } catch (error) {
    showToast('Lokale Daten konnten nicht geladen werden.', 'error');
  }
  state.online = isAppOnline();
  state.mock = {
    offline: isMockOffline(),
    rejectNext: getRejectNext(),
    token: api.mock.activeToken()
  };
  db.requestPersistentStorage();

  if (urlToken) {
    state.loginValue = urlToken;
    showLogin({ context: 'welcome', error: '', historyMode: 'replace' });
    await attemptLogin(urlToken, { source: 'qr' });
    state.booted = true;
    return;
  }

  if (state.access?.valid) {
    if (state.profiles.length === 0) {
      startOnboardingProfile();
      showMain('onboardingProfile', { historyMode: 'replace' });
    } else {
      showMain('home', { historyMode: 'replace' });
    }
    validateAndFlush();
  } else {
    state.access = null;
    state.loginValue = '';
    showLogin({ context: 'welcome', error: '', historyMode: 'replace' });
  }
  state.booted = true;
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      /* Ohne Service Worker funktioniert die App weiterhin online. */
    });
  });
}

window.__kompost = {
  state,
  api,
  openForm,
  openDetail,
  showMain,
  validateAndFlush,
  flushQueue,
  renderView
};

boot();
