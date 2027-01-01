import { fold } from './categorize.js';
import { parseRsaKey, signRs256, toBase64Url, utf8Bytes } from './hash.js';

const JWT_TTL_SECONDS = 3600;
const DEFAULT_CONSENT_SECONDS = 90 * 24 * 3600;

const b64url = (text) => toBase64Url(utf8Bytes(text));

export function makeJwt(applicationId, privateKey, now = Date.now()) {
  const iat = Math.floor(now / 1000);
  const header = { typ: 'JWT', alg: 'RS256', kid: applicationId };
  const claims = { iss: 'enablebanking.com', aud: 'api.enablebanking.com', iat, exp: iat + JWT_TTL_SECONDS };
  const unsigned = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(claims))}`;
  return `${unsigned}.${toBase64Url(signRs256(unsigned, privateKey))}`;
}

export class BankApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export class EnableBanking {
  constructor({ applicationId, privateKey, apiBase, redirectUrl }) {
    Object.assign(this, { applicationId, privateKey: parseRsaKey(privateKey), apiBase, redirectUrl });
  }

  // Signing takes noticeable time on a phone, so a token is reused for most of its life.
  token() {
    if (!this.jwt || Date.now() > this.jwtExpires) {
      this.jwt = makeJwt(this.applicationId, this.privateKey);
      this.jwtExpires = Date.now() + (JWT_TTL_SECONDS - 300) * 1000;
    }
    return this.jwt;
  }

  async request(method, path, { query, body } = {}) {
    // Built by hand because React Native's URL class is incomplete.
    const search = Object.entries(query ?? {})
      .filter(([, v]) => v !== undefined && v !== null)
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
    const url = `${this.apiBase.replace(/\/$/, '')}${path}${search ? `?${search}` : ''}`;
    const res = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${this.token()}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let data;
    try { data = text ? JSON.parse(text) : {}; } catch { data = {}; }
    if (!res.ok) {
      throw new BankApiError(res.status, data.message || data.error || `Enable Banking returned HTTP ${res.status}`);
    }
    return data;
  }

  async findIslandsbanki() {
    const { aspsps = [] } = await this.request('GET', '/aspsps', { query: { country: 'IS' } });
    const bank = aspsps.find((a) => fold(a.name).includes('islandsbanki'));
    if (!bank) throw new Error('Enable Banking does not currently list Íslandsbanki for this application.');
    return bank;
  }

  async startAuth(state) {
    const bank = await this.findIslandsbanki();
    const seconds = Math.min(bank.maximum_consent_validity ?? DEFAULT_CONSENT_SECONDS, DEFAULT_CONSENT_SECONDS);
    const { url } = await this.request('POST', '/auth', {
      body: {
        access: { valid_until: new Date(Date.now() + seconds * 1000).toISOString() },
        aspsp: { name: bank.name, country: bank.country ?? 'IS' },
        state,
        redirect_url: this.redirectUrl,
        psu_type: 'personal',
      },
    });
    return url;
  }

  createSession(code) {
    return this.request('POST', '/sessions', { body: { code } });
  }

  deleteSession(sessionId) {
    return this.request('DELETE', `/sessions/${encodeURIComponent(sessionId)}`);
  }

  getBalances(uid) {
    return this.request('GET', `/accounts/${encodeURIComponent(uid)}/balances`);
  }

  async *transactionPages(uid, dateFrom) {
    let continuationKey;
    const seenKeys = new Set();
    do {
      const page = await this.request('GET', `/accounts/${encodeURIComponent(uid)}/transactions`, {
        query: { date_from: dateFrom, transaction_status: 'BOOK', continuation_key: continuationKey },
      });
      yield page.transactions ?? [];
      continuationKey = page.continuation_key;
      if (continuationKey && seenKeys.has(continuationKey)) break;
      if (continuationKey) seenKeys.add(continuationKey);
    } while (continuationKey);
  }
}

export const newState = () => `krona-mobile-${Date.now().toString(36)}${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
