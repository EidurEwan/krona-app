import { fold } from './categorize.js';

const COLUMNS = {
  date: ['bokunardagur', 'bokunardags', 'bokunardags.', 'dagsetning', 'dags', 'dags.', 'faersludagur', 'date', 'booking date', 'vaxtadagur', 'vaxtadags', 'vaxtadags.'],
  amount: ['upphaed', 'fjarhaed', 'amount', 'faersla'],
  debit: ['ut', 'uttekt', 'debet', 'debit'],
  credit: ['inn', 'innborgun', 'innlegg', 'kredit', 'credit'],
  description: ['motadili', 'nafn', 'nafn motadila', 'lysing', 'texti', 'skyring', 'description', 'text', 'payee', 'counterparty'],
  details: ['tilvisun', 'skyring', 'texti', 'athugasemd', 'reference', 'details'],
  balance: ['stada', 'balance', 'eftirstodvar'],
  currency: ['mynt', 'gjaldmidill', 'currency'],
};

// Windows-1252 differs from Latin-1 only in 0x80-0x9f.
const CP1252 = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ';

// Returns null when the bytes aren't valid UTF-8. Hermes has no full TextDecoder, so this is by hand.
function decodeUtf8(bytes) {
  const parts = [];
  let out = '';
  for (let i = 0; i < bytes.length;) {
    const b = bytes[i++];
    let code;
    if (b < 0x80) code = b;
    else {
      const extra = b >= 0xf0 ? 3 : b >= 0xe0 ? 2 : b >= 0xc2 ? 1 : 0;
      if (!extra || b > 0xf4 || i + extra > bytes.length) return null;
      code = b & (0x3f >> extra);
      for (let k = 0; k < extra; k++) {
        const next = bytes[i++];
        if ((next & 0xc0) !== 0x80) return null;
        code = (code << 6) | (next & 0x3f);
      }
    }
    out += String.fromCodePoint(code);
    if (out.length > 4096) { parts.push(out); out = ''; }
  }
  parts.push(out);
  return parts.join('');
}

function decodeCp1252(bytes) {
  const parts = [];
  for (const b of bytes) parts.push(b >= 0x80 && b < 0xa0 ? CP1252[b - 0x80] : String.fromCharCode(b));
  return parts.join('');
}

function decode(buffer) {
  const bytes = buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf ? buffer.subarray(3) : buffer;
  return decodeUtf8(bytes) ?? decodeCp1252(bytes);
}

function detectDelimiter(text) {
  const sample = text.split(/\r?\n/).slice(0, 20).join('\n');
  const counts = [';', '\t', ','].map((d) => [d, sample.split(d).length]);
  return counts.sort((a, b) => b[1] - a[1])[0][0];
}

export function parseRows(text, delimiter = detectDelimiter(text)) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === delimiter) { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

// Accepts 1.234,56 / -1.234 / 1234.50 / 1 234 kr. / (1.234) / 1.234-
export function parseAmount(value) {
  let s = String(value ?? '').replace(/[\s ]/g, '').replace(/kr\.?|isk/gi, '').replace(/[−–]/g, '-');
  if (!s) return null;
  let negative = false;
  if (/^\(.*\)$/.test(s)) { negative = true; s = s.slice(1, -1); }
  if (s.endsWith('-')) { negative = !negative; s = s.slice(0, -1); }
  if (s.startsWith('-')) { negative = !negative; s = s.slice(1); }
  else if (s.startsWith('+')) s = s.slice(1);
  if (!/^[\d.,]*\d$/.test(s)) return null;

  const lastDot = s.lastIndexOf('.');
  const lastComma = s.lastIndexOf(',');
  if (lastDot >= 0 && lastComma >= 0) {
    const decimal = lastDot > lastComma ? '.' : ',';
    const thousands = decimal === '.' ? ',' : '.';
    s = s.split(thousands).join('').replace(decimal, '.');
  } else if (lastComma >= 0) {
    s = /^\d{1,3}(,\d{3})+$/.test(s) ? s.replaceAll(',', '') : s.replace(',', '.');
  } else if (lastDot >= 0 && /^\d{1,3}(\.\d{3})+$/.test(s)) {
    s = s.replaceAll('.', '');
  }
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 100) * (negative ? -1 : 1);
}

export function parseDate(value) {
  const s = String(value ?? '').trim();
  let y, m, d;
  let match = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (match) [, y, m, d] = match;
  else {
    match = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})(?!\d)/);
    if (!match) return null;
    [, d, m, y] = match;
    if (y.length === 2) y = `20${y}`;
  }
  const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const parsed = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === iso ? iso : null;
}

function findColumns(headers) {
  const folded = headers.map(fold);
  const used = new Set();
  const pick = (key) => {
    for (const name of COLUMNS[key]) {
      const i = folded.findIndex((h, idx) => h === name && !used.has(idx));
      if (i >= 0) { used.add(i); return i; }
    }
    return -1;
  };
  const columns = {};
  for (const key of ['date', 'amount', 'debit', 'credit', 'balance', 'currency', 'description', 'details']) {
    columns[key] = pick(key);
  }
  return columns;
}

const hasAmount = (c) => c.amount >= 0 || c.debit >= 0 || c.credit >= 0;

export function parseStatement(buffer) {
  const rows = parseRows(decode(buffer));
  // Exports may start with a few lines of account info before the real header.
  let headerIndex = -1;
  let columns;
  for (let i = 0; i < Math.min(rows.length, 25); i++) {
    const candidate = findColumns(rows[i]);
    if (candidate.date >= 0 && hasAmount(candidate)) {
      headerIndex = i;
      columns = candidate;
      break;
    }
  }
  if (headerIndex < 0) {
    const seen = rows.find((r) => r.filter(Boolean).length > 1)?.filter(Boolean).join(', ') || 'none';
    throw new Error(`Could not find date and amount columns. First row found: ${seen}`);
  }

  const transactions = [];
  let skipped = 0;
  for (const row of rows.slice(headerIndex + 1)) {
    if (!row.some((c) => c.trim())) continue;
    const date = parseDate(row[columns.date]);
    let amountMinor = columns.amount >= 0 ? parseAmount(row[columns.amount]) : null;
    if (amountMinor === null && (columns.debit >= 0 || columns.credit >= 0)) {
      const out = parseAmount(row[columns.debit]);
      const incoming = parseAmount(row[columns.credit]);
      if (out !== null || incoming !== null) amountMinor = (incoming ?? 0) - Math.abs(out ?? 0);
    }
    if (!date || amountMinor === null) { skipped++; continue; }
    transactions.push({
      date,
      amountMinor,
      description: row[columns.description]?.trim() || row[columns.details]?.trim() || '(no description)',
      details: columns.details >= 0 ? row[columns.details]?.trim() ?? '' : '',
      currency: row[columns.currency]?.trim().toUpperCase() || 'ISK',
      balanceMinor: columns.balance >= 0 ? parseAmount(row[columns.balance]) : null,
    });
  }
  return { transactions, skipped };
}
