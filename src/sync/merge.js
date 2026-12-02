// Deciding which reading position wins. One small record per book; the newest change wins.
// Only if BOTH devices moved since the last sync, to clearly different places, do we ask you.

export const CLOSE_ENOUGH = 40; // words

/**
 * @param {{index:number, updatedAt:number, dirty?:boolean, remoteStamp?:number}|undefined} local  dirty = you read since the last sync
 * @param {{index:number, updatedAt:number}|undefined} remote
 * @returns {'none'|'push'|'pull'|'conflict'}
 */
export function decide(local, remote) {
  if (!remote) return local ? 'push' : 'none';
  if (!local) return 'pull';
  const localChanged = local.dirty ?? true; // a flag, not a clock comparison: devices' clocks can disagree
  const remoteChanged = remote.updatedAt !== (local.remoteStamp || 0);
  if (localChanged && remoteChanged) {
    if (Math.abs(local.index - remote.index) <= CLOSE_ENOUGH) return local.updatedAt >= remote.updatedAt ? 'push' : 'pull';
    return 'conflict';
  }
  if (localChanged) return 'push';
  if (remoteChanged) return 'pull';
  return 'none';
}
