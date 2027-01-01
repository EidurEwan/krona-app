export const CATEGORIES = [
  'Income',
  'Groceries',
  'Eating out',
  'Transport',
  'Housing',
  'Utilities',
  'Phone & internet',
  'Subscriptions',
  'Health',
  'Shopping',
  'Entertainment',
  'Travel',
  'School fees',
  'Savings',
  'Transfers',
  'Uncategorized',
];

// Moves between your own accounts: left out of income and spending totals.
export const EXCLUDED_FROM_TOTALS = 'Transfers';
// Money set aside is neither income nor spending, even when the other account isn't tracked here.
export const SAVINGS_CATEGORY = 'Savings';
export const NOT_SPENDING_SQL = `('${EXCLUDED_FROM_TOTALS}', '${SAVINGS_CATEGORY}')`;
export const SCHOOL_CATEGORY = 'School fees';
// Money put aside rather than spent day to day: savings, school fees, and whatever a wallet is kept for.
// Left out of everyday figures (budget used, pace, forecasts, trends), where a big lump would skew them.
export const NOT_EVERYDAY_SQL = `(SELECT '${EXCLUDED_FROM_TOTALS}' UNION SELECT '${SAVINGS_CATEGORY}' UNION SELECT '${SCHOOL_CATEGORY}'
  UNION SELECT purpose FROM accounts WHERE purpose IS NOT NULL AND purpose != 'none')`;

// A wallet's budget purpose from its name, when it's clearly set aside for something other than saving.
export const guessPurpose = (name) => (/school|skol/.test(fold(name)) ? SCHOOL_CATEGORY : null);

// What money moved into a wallet counts as in the budget, or null for nothing.
// purpose is a category, 'none', or unset: then a savings wallet counts as Savings.
export const walletPurpose = (w) => (w.purpose === 'none' ? null : w.purpose ?? (w.kind === 'savings' ? SAVINGS_CATEGORY : null));

// The same, in SQL, for an accounts row under the alias a.
export const purposeSql = (a) => `(CASE WHEN ${a}.purpose = 'none' THEN NULL WHEN ${a}.purpose IS NOT NULL THEN ${a}.purpose WHEN ${a}.kind = 'savings' THEN '${SAVINGS_CATEGORY}' END)`;

// Head categories, in the order that assigns their chart colours.
export const GROUPS = ['Housing', 'Food', 'Savings', 'Transport', 'Lifestyle', 'Education', 'Other'];

// name: [kind, head category, Ionicons name]
export const CATEGORY_META = {
  Income: ['income', 'Income', 'cash'],
  Housing: ['expense', 'Housing', 'home'],
  Utilities: ['expense', 'Housing', 'flash'],
  'Phone & internet': ['expense', 'Housing', 'wifi'],
  Groceries: ['expense', 'Food', 'cart'],
  'Eating out': ['expense', 'Food', 'restaurant'],
  Savings: ['expense', 'Savings', 'trending-up'],
  Transport: ['expense', 'Transport', 'car'],
  Travel: ['expense', 'Transport', 'airplane'],
  Subscriptions: ['expense', 'Lifestyle', 'repeat'],
  Health: ['expense', 'Lifestyle', 'fitness'],
  Shopping: ['expense', 'Lifestyle', 'bag-handle'],
  Entertainment: ['expense', 'Lifestyle', 'film'],
  'School fees': ['expense', 'Education', 'school'],
  Uncategorized: ['expense', 'Other', 'help-circle'],
  Transfers: ['transfer', 'Other', 'swap-horizontal'],
};

const FOLD_MAP = { ð: 'd', þ: 'th', æ: 'ae' };

// Lowercase and strip Icelandic letters so "BÓNUS" and "bonus" compare equal.
export function fold(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[ðþæ]/g, (c) => FOLD_MAP[c])
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// Merchants whose real name starts with numbers, so they're never trimmed down.
const NUMBERED_NAMES = ['10-11'];

// A word with no letters in it: a number, a date, a reference like "*7781" or "#12", or a lone "-".
const notAName = (word) => !/\p{L}/u.test(word);
// A lone letter at the end, like the C in "BOLT EU C": a branch or terminal code, not part of the name.
const trailingCode = (word) => notAName(word) || /^\p{L}[^\p{L}\p{N}]*$/u.test(word);

// Splits a description into the merchant's name and the reference around it. Bank texts often start
// or end with something that changes every time: a card, terminal or receipt number, a date, or a
// letter for the branch or terminal. So words without letters are trimmed off both ends, and lone
// letters off the end: "0412 BÓNUS 7781" is BÓNUS, and "BOLT EU C" is BOLT EU. The name keeps its
// own spelling; reference is what was trimmed ("0412 · 7781"), or '' if nothing was.
export function splitMerchant(description) {
  const text = String(description ?? '').replace(/\s+/g, ' ').trim();
  const words = text.split(' ');
  const folded = fold(text);
  const named = NUMBERED_NAMES.some((name) => folded === name || folded.startsWith(`${name} `));
  let start = 0;
  let end = words.length;
  if (!named) while (start < end && notAName(words[start])) start++;
  while (end > Math.max(start, named ? 1 : 0) && trailingCode(words[end - 1])) end--;
  if (start >= end) return { name: text, reference: '' }; // Nothing but numbers: keep it all.
  const reference = [words.slice(0, start).join(' '), words.slice(end).join(' ')].filter(Boolean).join(' · ');
  return { name: words.slice(start, end).join(' '), reference };
}

// The merchant's name, as shown in lists: the description without its reference numbers.
export const merchantName = (description) => splitMerchant(description).name;

// The key a merchant is grouped and matched by, so "0412 BÓNUS" and "BÓNUS 7781" share their rules.
export const merchantKey = (description) => fold(merchantName(description));

const DEFAULT_RULES = [
  { category: 'Income', creditOnly: true, keywords: ['laun', 'launagreidsla', 'salary', 'tryggingastofnun', 'barnabaetur', 'vaxtabaetur', 'skatturinn'] },
  { category: 'Transfers', keywords: ['milli reikninga', 'eigin reikning', 'own account'] },
  { category: 'School fees', keywords: ['skolagjald', 'skolagjold', 'skolagjalda', 'skraningargjald', 'skraningargjold', 'haskoli islands', 'haskolinn i reykjavik', 'haskolinn a akureyri', 'tuition', 'school fee', 'school fees'] },
  { category: 'Groceries', keywords: ['bonus', 'kronan', 'hagkaup', 'netto', 'fjardarkaup', 'costco', 'kjorbudin', 'krambudin', 'melabudin', 'extra'] },
  { category: 'Eating out', keywords: ['dominos', "domino's", 'subway', 'serrano', 'kfc', 'taco bell', 'mcdonalds', 'wolt', 'aha', 'te og kaffi', 'kaffitar', 'joe & the juice', 'bakari', 'veitingar', 'restaurant', 'grillhusid', 'saeta svinid'] },
  { category: 'Transport', keywords: ['n1', 'olis', 'ob', 'orkan', 'atlantsolia', 'straeto', 'hopp', 'zipcar', 'bilastaedi', 'easypark', 'parka', 'taxi', 'hreyfill'] },
  { category: 'Housing', keywords: ['leiga', 'husaleiga', 'husfelag', 'husfelagid', 'alma', 'bjarg', 'ibudalan', 'husnaedislan'] },
  { category: 'Utilities', keywords: ['veitur', 'orka natturunnar', 'hs orka', 'hs veitur', 'orkusalan', 'rafmagn'] },
  { category: 'Phone & internet', keywords: ['siminn', 'nova', 'vodafone', 'syn', 'hringdu', 'ljosleidarinn'] },
  { category: 'Subscriptions', keywords: ['netflix', 'spotify', 'disney', 'youtube', 'apple.com/bill', 'icloud', 'storytel', 'hbo', 'max', 'viaplay', 'claude', 'openai'] },
  { category: 'Health', keywords: ['lyfja', 'lyfjaver', 'apotekarinn', 'apotek', 'heilsugaesla', 'tannlaeknir', 'world class', 'reebok fitness'] },
  { category: 'Shopping', keywords: ['ikea', 'elko', 'rumfatalagerinn', 'husasmidjan', 'byko', 'lindex', 'zara', 'h&m', 'amazon', 'temu', 'kringlan', 'smaralind', 'penninn', 'eymundsson'] },
  { category: 'Entertainment', keywords: ['sambio', 'sambioin', 'smarabio', 'laugarasbio', 'bio paradis', 'tix.is', 'steam', 'playstation', 'sundlaug'] },
  { category: 'Travel', keywords: ['icelandair', 'play air', 'booking.com', 'airbnb', 'expedia', 'keflavik airport', 'isavia'] },
].map((rule) => ({
  ...rule,
  patterns: rule.keywords.map(
    (k) => new RegExp(`(?<![\\p{L}\\p{N}])${fold(k).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'u'),
  ),
}));

// customRules: Map of merchantKey(description) -> category, created when you correct a transaction.
export function categorize({ description, details, amountMinor }, customRules = new Map()) {
  const custom = customRules.get(merchantKey(description));
  if (custom) return custom;
  const text = fold(`${description ?? ''} ${details ?? ''}`);
  for (const rule of DEFAULT_RULES) {
    if (rule.creditOnly && amountMinor <= 0) continue;
    if (rule.patterns.some((p) => p.test(text))) return rule.category;
  }
  return 'Uncategorized';
}
