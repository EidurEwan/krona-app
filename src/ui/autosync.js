import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { syncDue } from '../core/autosync.js';
import { getSession } from '../core/db.js';
import { bankSupported, syncNow } from './bank.js';
import { useApp } from './store.js';

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// Syncs with the bank whenever Krona opens or comes back to the front, if it's been a while.
// Quiet about it: a toast only when something new came in, and nothing at all if it fails
// (the bank sheet still shows the problem when you sync by hand).
export function AutoSync() {
  const { db, bump, toast } = useApp();
  const running = useRef(false);
  useEffect(() => {
    if (!bankSupported) return undefined;
    const run = async () => {
      if (running.current || !syncDue(db, getSession(db))) return;
      running.current = true;
      try {
        const result = await syncNow(db);
        bump();
        if (result.added) toast(`Synced: ${plural(result.added, 'new transaction')}.`);
      } catch {
        // Left for the next time the app opens.
      } finally {
        running.current = false;
      }
    };
    run();
    const sub = AppState.addEventListener('change', (state) => { if (state === 'active') run(); });
    return () => sub.remove();
  }, [db, bump, toast]);
  return null;
}
