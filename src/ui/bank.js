import * as SecureStore from 'expo-secure-store';
import * as WebBrowser from 'expo-web-browser';
import { Platform } from 'react-native';
import { getSession, resetAll } from '../core/db.js';
import { EnableBanking, newState } from '../core/enablebanking.js';
import { parseRsaKey } from '../core/hash.js';
import { completeAuth, syncBank } from '../core/sync.js';
import { getSetting, setSetting } from '../core/wallets.js';

const API_BASE = 'https://api.enablebanking.com';
const AUTH_STATE_TTL_MS = 30 * 60 * 1000;
const CHUNK = 1800; // Secure storage may refuse values over about 2 KB, and RSA keys are larger.
const KEY_NAME = 'bankPrivateKey';

export const bankSupported = Platform.OS !== 'web';

async function saveKey(pem) {
  const chunks = pem.match(new RegExp(`[\\s\\S]{1,${CHUNK}}`, 'g'));
  await SecureStore.setItemAsync(`${KEY_NAME}.count`, String(chunks.length));
  await Promise.all(chunks.map((c, i) => SecureStore.setItemAsync(`${KEY_NAME}.${i}`, c)));
}

async function loadKey() {
  if (!bankSupported) return null;
  const count = Number(await SecureStore.getItemAsync(`${KEY_NAME}.count`));
  if (!count) return null;
  const parts = await Promise.all(Array.from({ length: count }, (_, i) => SecureStore.getItemAsync(`${KEY_NAME}.${i}`)));
  return parts.join('');
}

export async function bankConfig(db) {
  return {
    applicationId: getSetting(db, 'bank.applicationId', ''),
    redirectUrl: getSetting(db, 'bank.redirectUrl', ''),
    hasKey: Boolean(await loadKey()),
  };
}

export async function saveBankConfig(db, { applicationId, redirectUrl, pem }) {
  if (!applicationId.trim()) throw new Error('Enter the application ID.');
  if (!/^https:\/\/\S+$/.test(redirectUrl.trim())) throw new Error('Enter the full https redirect URL you registered.');
  if (pem) {
    parseRsaKey(pem); // Refuses anything that isn't a usable key.
    await saveKey(pem);
  } else if (!(await loadKey())) {
    throw new Error('Choose your private key file.');
  }
  setSetting(db, 'bank.applicationId', applicationId.trim());
  setSetting(db, 'bank.redirectUrl', redirectUrl.trim());
}

async function client(db) {
  const { applicationId, redirectUrl } = await bankConfig(db);
  const privateKey = await loadKey();
  if (!applicationId || !privateKey) throw new Error('Set up the bank connection first.');
  return new EnableBanking({ applicationId, privateKey, apiBase: API_BASE, redirectUrl });
}

const param = (url, name) => {
  const match = String(url).match(new RegExp(`[?&]${name}=([^&#]*)`));
  return match ? decodeURIComponent(match[1].replace(/\+/g, ' ')) : null;
};

// Finishes a bank login from the address it returned to.
export async function finishConnect(db, returned) {
  const url = String(returned).trim();
  const error = param(url, 'error');
  if (error) throw new Error(param(url, 'error_description') || error);
  const state = param(url, 'state') ?? '';
  const code = param(url, 'code');
  const pending = db.prepare('SELECT created_at FROM pending_auth WHERE state = ?').get(state);
  db.prepare('DELETE FROM pending_auth WHERE state = ? OR created_at < ?').run(state, Date.now() - AUTH_STATE_TTL_MS);
  if (!pending || pending.created_at < Date.now() - AUTH_STATE_TTL_MS) {
    throw new Error('That bank login is no longer valid. Start the connection again.');
  }
  if (!code) throw new Error('The bank did not return an authorization code.');
  const bank = await client(db);
  const accounts = await completeAuth(db, bank, code);
  return { accounts, ...(await syncBank(db, bank)) };
}

// Opens the bank login. Returns the outcome if it came straight back, or null if the
// address has to be pasted, as it does in Expo Go, which can't receive krona:// links.
export async function startConnect(db) {
  const bank = await client(db);
  const state = newState();
  const url = await bank.startAuth(state);
  db.prepare('INSERT INTO pending_auth (state, created_at) VALUES (?, ?)').run(state, Date.now());
  const result = await WebBrowser.openAuthSessionAsync(url, 'krona://callback');
  if (result.type === 'success' && result.url) return finishConnect(db, result.url);
  return null;
}

export async function syncNow(db) {
  return syncBank(db, await client(db));
}

// Ending the session at the bank's side is a courtesy: local data is cleared even if this fails.
export async function resetEverything(db) {
  const session = getSession(db);
  let bankSessionEnded = !session;
  if (session) {
    try {
      await (await client(db)).deleteSession(session.session_id);
      bankSessionEnded = true;
    } catch {
      bankSessionEnded = false;
    }
  }
  resetAll(db);
  return { bankSessionEnded };
}
