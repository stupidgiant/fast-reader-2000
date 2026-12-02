// One sync pass: send books the other device doesn't have, fetch books this device doesn't have,
// then settle reading positions with decide(). Nothing is ever deleted from Drive.
import { decide } from './merge.js';
import { journalName } from './journal.js';
import { TOKENIZER_VERSION } from '../text.js';

export const bookName = id => `book-${id}`;
export const progressName = id => `progress-${id}.json`;

/**
 * @param {object} deps
 * @param {ReturnType<import('./drive.js').createDrive>} deps.drive
 * @param {{listMeta, getFile, getProgress, putProgress}} deps.store
 * @param {(file:{id:string,name:string,appProperties:object}, buffer:ArrayBuffer)=>Promise<void>} deps.importRemote  verify + import a downloaded book
 * @param {(meta, local, remote)=>Promise<'local'|'remote'>} deps.askConflict
 * @param {(text:string)=>void} [deps.status]
 * @param {(id:string, index:number)=>void} [deps.onPulled]
 * @param {string} deps.device
 * @param {(id:string, remote:object)=>Promise<object>} [deps.mapRemote]  translate a position saved with older word-splitting rules
 * @param {{deviceId:string, build:()=>Promise<object>, apply:(journals:object[])=>Promise<{sessions:number, words:number}>, seen:Record<string,string>, lastUploaded:string, remember:(seen:Record<string,string>, uploaded:string)=>void}} [deps.journal]  stats + words
 */
export async function syncAll({ drive, store, importRemote, askConflict, status = () => {}, onPulled = () => {}, device, journal, mapRemote, now = Date.now }) {
  const summary = { uploaded: 0, downloaded: 0, positions: 0, conflicts: 0, sessions: 0, words: 0 };
  status('Checking Drive…');
  const files = await drive.list();
  const remoteBooks = new Map(), remoteProgress = new Map();
  for (const f of files) {
    const id = f.appProperties?.bookId;
    if (!id) continue;
    if (f.name === bookName(id) && !remoteBooks.has(id)) remoteBooks.set(id, f);
    if (f.name === progressName(id)) {
      const prev = remoteProgress.get(id);
      if (!prev || f.modifiedTime > prev.modifiedTime) remoteProgress.set(id, f);
    }
  }

  const metas = await store.listMeta();
  const localIds = new Set(metas.map(m => m.id));
  for (const meta of metas) {
    if (remoteBooks.has(meta.id)) continue;
    const file = await store.getFile(meta.id);
    if (!file?.blob) continue;
    status(`Uploading “${meta.title}”…`);
    await drive.create(bookName(meta.id), file.blob, { stillword: 'book', bookId: meta.id, title: String(meta.title).slice(0, 100), format: meta.format, fileName: String(meta.fileName || '').slice(0, 100) });
    summary.uploaded++;
  }
  for (const [id, f] of remoteBooks) {
    if (localIds.has(id)) continue;
    status(`Downloading “${f.appProperties?.title || 'book'}”…`);
    await importRemote(f, await drive.downloadBuffer(f.id));
    localIds.add(id);
    summary.downloaded++;
  }

  const metaById = new Map((await store.listMeta()).map(m => [m.id, m]));
  for (const id of localIds) {
    const local = await store.getProgress(id);
    const rf = remoteProgress.get(id);
    let remote;
    // Skip the download when the Drive file hasn't changed since our last sync.
    if (rf) remote = local && local.remoteModified === rf.modifiedTime ? { index: local.index, updatedAt: local.remoteStamp || 0, tv: TOKENIZER_VERSION } : await drive.downloadJson(rf.id);
    if (remote && mapRemote && (remote.tv || 1) < TOKENIZER_VERSION) remote = await mapRemote(id, remote);
    let action = decide(local, remote);
    if (action === 'conflict') {
      summary.conflicts++;
      action = (await askConflict(metaById.get(id), local, remote)) === 'local' ? 'push' : 'pull';
    }
    if (action === 'push' && local) {
      const record = { bookId: id, index: local.index, total: local.total, updatedAt: local.updatedAt, device, finishedAt: local.finishedAt, tv: TOKENIZER_VERSION };
      const body = new Blob([JSON.stringify(record)], { type: 'application/json' });
      const saved = rf ? await drive.update(rf.id, body) : await drive.create(progressName(id), body, { stillword: 'progress', bookId: id });
      const latest = (await store.getProgress(id)) || local; // you may have kept reading during the upload
      const untouched = latest.updatedAt === local.updatedAt;
      await store.putProgress({ ...latest, dirty: !untouched, syncedAt: now(), remoteStamp: local.updatedAt, remoteModified: saved.modifiedTime });
      summary.positions++;
    } else if (action === 'pull' && remote) {
      await store.putProgress({ id, index: remote.index, total: remote.total ?? local?.total, updatedAt: remote.updatedAt, device: remote.device, finishedAt: remote.finishedAt ?? local?.finishedAt, dirty: false, syncedAt: now(), remoteStamp: remote.updatedAt, remoteModified: rf.modifiedTime });
      onPulled(id, remote.index);
      summary.positions++;
    }
  }

  // Stats and looked-up words: read the other devices' journals, then publish ours.
  if (journal) {
    status('Syncing stats and words…');
    const journals = files.filter(f => f.appProperties?.stillword === 'journal');
    const seen = { ...journal.seen }, incoming = [];
    for (const f of journals) {
      if (f.appProperties.deviceId === journal.deviceId || seen[f.id] === f.modifiedTime) continue;
      incoming.push(await drive.downloadJson(f.id));
      seen[f.id] = f.modifiedTime;
    }
    const applied = await journal.apply(incoming);
    summary.sessions = applied.sessions; summary.words = applied.words;
    const text = JSON.stringify(await journal.build());
    let uploaded = journal.lastUploaded;
    const own = journals.find(f => f.appProperties.deviceId === journal.deviceId);
    if (text !== journal.lastUploaded || !own) {
      const body = new Blob([text], { type: 'application/json' });
      const saved = own ? await drive.update(own.id, body) : await drive.create(journalName(journal.deviceId), body, { stillword: 'journal', deviceId: journal.deviceId });
      seen[saved.id] = saved.modifiedTime; uploaded = text;
    }
    journal.remember(seen, uploaded);
  }
  return summary;
}
