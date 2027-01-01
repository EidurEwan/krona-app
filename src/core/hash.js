// SHA-256 and RSA signing with no platform crypto: the same code runs on Hermes, in browsers and in Node.

const K = new Uint32Array(64);
const H0 = new Uint32Array(8);
{
  const primes = [];
  for (let n = 2; primes.length < 64; n++) if (primes.every((p) => n % p)) primes.push(n);
  const frac = (x) => ((x - Math.floor(x)) * 2 ** 32) >>> 0;
  primes.forEach((p, i) => {
    K[i] = frac(Math.cbrt(p));
    if (i < 8) H0[i] = frac(Math.sqrt(p));
  });
}

export function utf8Bytes(text) {
  const out = [];
  for (const ch of String(text)) {
    const c = ch.codePointAt(0);
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return Uint8Array.from(out);
}

export function sha256(input) {
  const bytes = typeof input === 'string' ? utf8Bytes(input) : input;
  const length = ((bytes.length + 9 + 63) >> 6) << 6;
  const msg = new Uint8Array(length);
  msg.set(bytes);
  msg[bytes.length] = 0x80;
  const view = new DataView(msg.buffer);
  view.setUint32(length - 8, Math.floor((bytes.length * 8) / 2 ** 32));
  view.setUint32(length - 4, (bytes.length * 8) >>> 0);

  const h = Uint32Array.from(H0);
  const w = new Uint32Array(64);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < length; off += 64) {
    for (let t = 0; t < 16; t++) w[t] = view.getUint32(off + t * 4);
    for (let t = 16; t < 64; t++) {
      const s0 = rotr(w[t - 15], 7) ^ rotr(w[t - 15], 18) ^ (w[t - 15] >>> 3);
      const s1 = rotr(w[t - 2], 17) ^ rotr(w[t - 2], 19) ^ (w[t - 2] >>> 10);
      w[t] = (w[t - 16] + s0 + w[t - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, i] = h;
    for (let t = 0; t < 64; t++) {
      const t1 = (i + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[t] + w[t]) | 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      i = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    [a, b, c, d, e, f, g, i].forEach((v, n) => { h[n] = (h[n] + v) >>> 0; });
  }
  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  for (let n = 0; n < 8; n++) outView.setUint32(n * 4, h[n]);
  return out;
}

const toHex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
export const sha256Hex = (input) => toHex(sha256(input));

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
export function toBase64Url(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += B64[n >> 18] + B64[(n >> 12) & 63];
    if (i + 1 < bytes.length) out += B64[(n >> 6) & 63];
    if (i + 2 < bytes.length) out += B64[n & 63];
  }
  return out;
}

function fromBase64(text) {
  const clean = text.replace(/[^A-Za-z0-9+/]/g, '').replaceAll('+', '-').replaceAll('/', '_');
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let bits = 0;
  let value = 0;
  let n = 0;
  for (const ch of clean) {
    value = (value << 6) | B64.indexOf(ch);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[n++] = (value >> bits) & 255;
      value &= (1 << bits) - 1;
    }
  }
  return out;
}

// Reads a DER structure's direct children as [tag, bytes] pairs.
function derChildren(bytes) {
  const items = [];
  for (let i = 0; i < bytes.length;) {
    const tag = bytes[i++];
    let len = bytes[i++];
    if (len & 0x80) {
      const count = len & 0x7f;
      len = 0;
      for (let k = 0; k < count; k++) len = len * 256 + bytes[i++];
    }
    items.push([tag, bytes.subarray(i, i + len)]);
    i += len;
  }
  return items;
}

const toBigInt = (bytes) => BigInt(`0x${toHex(bytes) || '0'}`);

// Accepts PKCS#8 ("BEGIN PRIVATE KEY") and PKCS#1 ("BEGIN RSA PRIVATE KEY").
export function parseRsaKey(pem) {
  if (typeof pem !== 'string') return pem; // Already parsed.
  if (!/-----BEGIN (RSA )?PRIVATE KEY-----/.test(pem)) throw new Error('That is not an unencrypted RSA private key (.pem) file.');
  const [[, outer]] = derChildren(fromBase64(pem.replace(/-----[^-]+-----/g, '')));
  let parts = derChildren(outer);
  // PKCS#8 wraps PKCS#1 in an octet string, after an algorithm sequence.
  if (parts[1][0] === 0x30) parts = derChildren(derChildren(parts[2][1])[0][1]);
  const [n, , , p, q, dp, dq, qinv] = parts.slice(1).map(([, v]) => toBigInt(v));
  return { n, p, q, dp, dq, qinv, size: Math.ceil(n.toString(16).length / 2) };
}

function modPow(base, exp, mod) {
  let result = 1n;
  const b = base % mod;
  for (const digit of exp.toString(2)) {
    result = (result * result) % mod;
    if (digit === '1') result = (result * b) % mod;
  }
  return result;
}

const DIGEST_INFO = [0x30, 0x31, 0x30, 0x0d, 0x06, 0x09, 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x01, 0x05, 0x00, 0x04, 0x20];

// RSASSA-PKCS1-v1_5 with SHA-256, using the key's CRT values to keep it fast.
export function signRs256(message, pem) {
  const key = parseRsaKey(pem);
  const encoded = new Uint8Array(key.size).fill(0xff);
  encoded[0] = 0;
  encoded[1] = 1;
  const t = [...DIGEST_INFO, ...sha256(message)];
  encoded[key.size - t.length - 1] = 0;
  encoded.set(t, key.size - t.length);

  const m = toBigInt(encoded);
  const m1 = modPow(m, key.dp, key.p);
  const m2 = modPow(m, key.dq, key.q);
  const h = (key.qinv * (((m1 - m2) % key.p) + key.p)) % key.p;
  const hex = (m2 + h * key.q).toString(16).padStart(key.size * 2, '0');
  return Uint8Array.from(hex.match(/../g), (b) => parseInt(b, 16));
}
