// When Krona syncs with the bank by itself, and when to warn that bank access is running out.

// Sooner than this after the last sync, opening the app again doesn't sync.
export const SYNC_EVERY_MS = 30 * 60 * 1000;
// Bank access lasts up to 90 days; this close to the end, Krona says so.
export const WARN_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

// How the bank consent stands: null with no connection, else whether it has run out and the days left.
export function consentState(session, now = new Date()) {
  if (!session?.valid_until) return null;
  const left = new Date(session.valid_until).getTime() - now.getTime();
  return { expired: left <= 0, daysLeft: Math.max(0, Math.ceil(left / DAY_MS)), soon: left > 0 && left <= WARN_DAYS * DAY_MS };
}

// Whether it's time for a sync of its own: connected, access still valid, and not synced in the last while.
export function syncDue(db, session, now = new Date()) {
  const consent = consentState(session, now);
  if (!consent || consent.expired) return false;
  // The account synced longest ago decides, so one that keeps failing gets tried again.
  const { count, last } = db.prepare("SELECT COUNT(*) AS count, MIN(last_synced_at) AS last FROM accounts WHERE source = 'bank' AND uid IS NOT NULL").get();
  if (!count) return false;
  return !last || now.getTime() - new Date(last).getTime() >= SYNC_EVERY_MS;
}
