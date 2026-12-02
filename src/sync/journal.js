// Stats and looked-up words travel between devices as "journals": each device writes ONLY its own
// journal file (journal-<deviceId>.json) and reads everyone else's. Nobody overwrites anybody, so there
// is nothing to resolve — just merge.

export const journalName = deviceId => `journal-${deviceId}.json`;
export const wordKey = w => `${w.bookId || ''}|${String(w.word).toLowerCase()}`;

/** What this device publishes: the sessions it recorded, plus the full word list and removals. */
export function buildJournal({ deviceId, device, sessions, words, removed }) {
  return {
    version: 1, deviceId, device,
    sessions: sessions.filter(s => !s.device || s.device === deviceId).map(s => ({ ...s, device: s.device || deviceId })),
    words, removed,
  };
}

/**
 * Merge word lists. A removal wins over any copy of that word looked up before it was removed;
 * looking the word up again afterwards brings it back.
 * @returns {{words:object[], removed:Record<string,number>}}
 */
export function mergeWords(lists, removals) {
  const removed = {};
  for (const r of removals) for (const [k, at] of Object.entries(r || {})) removed[k] = Math.max(removed[k] || 0, at);
  const byKey = new Map();
  for (const list of lists) for (const w of list || []) {
    const k = wordKey(w), prev = byKey.get(k);
    if (!prev || (w.addedAt || 0) > (prev.addedAt || 0)) byKey.set(k, w);
  }
  const words = [...byKey.values()].filter(w => !(removed[wordKey(w)] >= (w.addedAt || 0))).sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
  return { words, removed };
}

/** Sessions from other devices that are new or have grown since we last saw them. */
export function sessionsToStore(localById, remoteSessions) {
  return remoteSessions.filter(s => {
    const mine = localById.get(s.id);
    return !mine || (s.end || 0) > (mine.end || 0) || (s.words || 0) > (mine.words || 0);
  });
}
