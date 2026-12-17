import { FORMS } from './forms.js';
import { normalizeToken, sleep, uid } from './utils.js';

export class ApiError extends Error {
  constructor(status, code, message) {
    super(message || 'Anfrage fehlgeschlagen.');
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export const apiMode = 'mock';

const MOCK_KEY = 'kompost.mockServer.v1';
const OFFLINE_KEY = 'kompost.mockOffline';
const REJECT_KEY = 'kompost.mockRejectNext';
const DELAY_KEY = 'kompost.mockDelay';

let memoryServer = null;

function readStorage(key, fallback = null) {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : raw;
  } catch (error) {
    return fallback;
  }
}

function writeStorage(key, value) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch (error) {
    /* Demo funktioniert auch ohne localStorage so lange die Seite offen bleibt. */
  }
}

function defaultServer() {
  return {
    activeTokens: ['DEMO2026'],
    submissions: {},
    seq: 1042
  };
}

function loadServer() {
  const raw = readStorage(MOCK_KEY, null);
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.activeTokens) && parsed.submissions) return parsed;
    } catch (error) {
      /* ungültigen Zustand zurücksetzen */
    }
  }
  if (!memoryServer) memoryServer = defaultServer();
  return memoryServer;
}

function saveServer(server) {
  memoryServer = server;
  writeStorage(MOCK_KEY, JSON.stringify(server));
}

function mockToken(value) {
  return normalizeToken(value).toUpperCase();
}

function delayScale() {
  const raw = readStorage(DELAY_KEY, null);
  if (raw === null || raw === '') return 1;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : 1;
}

async function wait(baseMs) {
  const ms = Math.round(baseMs * delayScale());
  if (ms > 0) await sleep(ms);
}

export function isMockOffline() {
  return readStorage(OFFLINE_KEY, '0') === '1';
}

export function setMockOffline(offline) {
  writeStorage(OFFLINE_KEY, offline ? '1' : '0');
}

export function getRejectNext() {
  return readStorage(REJECT_KEY, '0') === '1';
}

export function setRejectNext(value) {
  writeStorage(REJECT_KEY, value ? '1' : '0');
}

export function isAppOnline() {
  const browserOnline = typeof navigator === 'undefined' ? true : navigator.onLine !== false;
  return browserOnline && !isMockOffline();
}

function assertOnline() {
  if (!isAppOnline()) {
    throw new ApiError(0, 'network_error', 'Keine Internetverbindung.');
  }
}

function assertAuthorized(server, token) {
  const normalized = mockToken(token);
  if (!normalized || !server.activeTokens.includes(normalized)) {
    throw new ApiError(401, 'token_invalid', 'Dieser Zugang ist nicht mehr gültig.');
  }
}

function generateDemoToken() {
  const bytes = new Uint8Array(4);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('').toUpperCase();
  return `K-${hex.slice(0, 4)}-${hex.slice(4, 8)}`;
}

function todayYear() {
  return String(new Date().getFullYear());
}

function cleanPayload(payload) {
  const items = (payload.items || []).map((item) => ({
    itemId: item.itemId,
    quantity: item.unit === 'stk' ? Math.floor(Number(item.quantity)) : Math.round(Number(item.quantity) * 100) / 100,
    unit: item.unit
  }));
  return {
    formId: payload.formId,
    customer: payload.customer,
    items,
    confirmed: Boolean(payload.confirmed)
  };
}

/**
 * Mock-API mit derselben Oberfläche, die später die echte HTTP-API bekommt:
 *   api.validateSession(token, { signal? })
 *   api.submit(token, idempotencyKey, payload)
 */
export const api = {
  mode: apiMode,

  async validateSession(token) {
    await wait(420);
    assertOnline();
    const server = loadServer();
    assertAuthorized(server, token);
    return { valid: true, allowedForms: Object.keys(FORMS) };
  },

  async submit(token, idempotencyKey, payload) {
    await wait(680);
    assertOnline();
    const key = normalizeToken(idempotencyKey);
    if (!key) throw new ApiError(400, 'missing_idempotency_key', 'Idempotency-Key fehlt.');
    const server = loadServer();
    assertAuthorized(server, token);

    if (server.submissions[key]) {
      return { ...server.submissions[key] };
    }

    if (getRejectNext()) {
      setRejectNext(false);
      throw new ApiError(422, 'validation_failed', 'Mock: Die Anlieferung wurde vom Server abgelehnt. Bitte Angaben prüfen.');
    }

    const cleaned = cleanPayload(payload || {});
    if (!cleaned.formId || !FORMS[cleaned.formId]) {
      throw new ApiError(422, 'validation_failed', 'Unbekanntes Formular.');
    }
    if (!cleaned.items.length) {
      throw new ApiError(422, 'validation_failed', 'Es wurde keine Menge angegeben.');
    }
    if (!cleaned.confirmed) {
      throw new ApiError(422, 'validation_failed', 'Die Mengenangabe wurde nicht bestätigt.');
    }
    if (!cleaned.customer || !cleaned.customer.type) {
      throw new ApiError(422, 'validation_failed', 'Kundendaten fehlen.');
    }

    server.seq = (Number(server.seq) || 1042) + 1;
    const response = {
      id: `sub_${uid().slice(0, 8)}`,
      reference: `AN-${todayYear()}-${server.seq}`,
      receivedAt: new Date().toISOString()
    };
    server.submissions[key] = { ...response, formId: cleaned.formId };
    saveServer(server);
    return { ...response };
  },

  mock: {
    activeToken() {
      const server = loadServer();
      return server.activeTokens[server.activeTokens.length - 1] || '';
    },

    rotateToken() {
      const server = loadServer();
      const next = generateDemoToken();
      server.activeTokens = [next];
      saveServer(server);
      return next;
    },

    resetServer() {
      memoryServer = defaultServer();
      saveServer(memoryServer);
      setMockOffline(false);
      setRejectNext(false);
      return memoryServer;
    },

    getDelay() {
      return delayScale();
    },

    setDelay(ms) {
      const value = Number(ms);
      if (Number.isFinite(value) && value >= 0) writeStorage(DELAY_KEY, String(value));
    },

    serverState() {
      return JSON.parse(JSON.stringify(loadServer()));
    }
  }
};
