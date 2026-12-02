import test from 'node:test';
import assert from 'node:assert/strict';
import { decide } from '../src/sync/merge.js';
import { syncAll } from '../src/sync/sync.js';

test('decide: newest change wins, real clashes are asked', () => {
  assert.equal(decide(undefined, undefined), 'none');
  assert.equal(decide({ index: 5, updatedAt: 1, dirty: true }, undefined), 'push');
  assert.equal(decide(undefined, { index: 5, updatedAt: 1 }), 'pull');
  assert.equal(decide({ index: 5, updatedAt: 10, dirty: false, remoteStamp: 10 }, { index: 5, updatedAt: 10 }), 'none');
  assert.equal(decide({ index: 9, updatedAt: 20, dirty: true, remoteStamp: 10 }, { index: 5, updatedAt: 10 }), 'push');
  assert.equal(decide({ index: 5, updatedAt: 10, dirty: false, remoteStamp: 10 }, { index: 900, updatedAt: 30 }), 'pull');
  assert.equal(decide({ index: 100, updatedAt: 40, dirty: true, remoteStamp: 10 }, { index: 900, updatedAt: 30 }), 'conflict');
  assert.equal(decide({ index: 100, updatedAt: 40, dirty: true, remoteStamp: 10 }, { index: 110, updatedAt: 30 }), 'push', 'close positions: no question');
});

// --- fakes -------------------------------------------------------------
function fakeDrive() {
  const files = new Map(); let n = 0, t = 0;
  const stamp = () => `2026-12-02T10:00:${String(++t).padStart(2, '0')}Z`;
  return {
    files,
    async list() { return [...files.values()].map(({ blob, ...f }) => f); },
    async downloadBuffer(id) { return files.get(id).blob.arrayBuffer(); },
    async downloadJson(id) { return JSON.parse(await files.get(id).blob.text()); },
    async create(name, blob, appProperties) { const id = `f${++n}`; files.set(id, { id, name, blob, appProperties, modifiedTime: stamp() }); return { id, modifiedTime: files.get(id).modifiedTime }; },
    async update(id, blob) { const f = files.get(id); f.blob = blob; f.modifiedTime = stamp(); return { id, modifiedTime: f.modifiedTime }; },
  };
}
function fakeStore(books) {
  const meta = new Map(books.map(b => [b.id, b])), progress = new Map();
  return {
    progress,
    async listMeta() { return [...meta.values()]; },
    async getFile(id) { return { blob: new Blob([`file ${id}`], { type: 'application/pdf' }) }; },
    async getProgress(id) { return progress.get(id); },
    async putProgress(r) { progress.set(r.id ?? r.bookId, { ...r, id: r.id ?? r.bookId }); },
    add(b) { meta.set(b.id, b); },
  };
}

test('two devices: books travel both ways, positions follow, clashes are asked once', async () => {
  const drive = fakeDrive();
  const tablet = fakeStore([{ id: 'A', title: 'Book A', format: 'pdf' }]);
  const computer = fakeStore([{ id: 'B', title: 'Book B', format: 'epub' }]);
  const importer = store => async (f, buffer) => { assert.equal(new TextDecoder().decode(buffer), `file ${f.appProperties.bookId}`); store.add({ id: f.appProperties.bookId, title: f.appProperties.title }); };
  const never = async () => { throw new Error('should not ask'); };

  await tablet.putProgress({ id: 'A', index: 120, updatedAt: 1000, dirty: true });
  let r = await syncAll({ drive, store: tablet, importRemote: importer(tablet), askConflict: never, device: 'Tablet' });
  assert.deepEqual([r.uploaded, r.downloaded, r.positions], [1, 0, 1]);

  r = await syncAll({ drive, store: computer, importRemote: importer(computer), askConflict: never, device: 'Computer' });
  assert.deepEqual([r.uploaded, r.downloaded], [1, 1]);
  assert.equal((await computer.getProgress('A')).index, 120, 'computer picks up the tablet position');

  r = await syncAll({ drive, store: tablet, importRemote: importer(tablet), askConflict: never, device: 'Tablet' });
  assert.equal(r.downloaded, 1, 'tablet gets book B');
  assert.equal(r.positions, 0, 'nothing changed: no position traffic');

  // both read offline at different places
  await tablet.putProgress({ ...(await tablet.getProgress('A')), index: 5000, updatedAt: 2000, dirty: true });
  await computer.putProgress({ ...(await computer.getProgress('A')), index: 300, updatedAt: 2100, dirty: true });
  await syncAll({ drive, store: tablet, importRemote: importer(tablet), askConflict: never, device: 'Tablet' });
  let asked = 0;
  r = await syncAll({ drive, store: computer, importRemote: importer(computer), device: 'Computer', askConflict: async (meta, local, remote) => { asked++; assert.equal(meta.id, 'A'); assert.equal(remote.index, 5000); return 'remote'; } });
  assert.equal(asked, 1);
  assert.equal((await computer.getProgress('A')).index, 5000);
  const names = [...drive.files.values()].map(f => f.name).sort();
  assert.deepEqual(names, ['book-A', 'book-B', 'progress-A.json'], 'one file per book, one progress file, nothing duplicated');
});

import { mergeWords, buildJournal, sessionsToStore } from '../src/sync/journal.js';

test('journal: words merge per book; removals win unless looked up again later', () => {
  const tablet = [{ word: 'ineffable', bookId: 'A', addedAt: 10 }, { word: 'farola', bookId: 'B', addedAt: 20 }];
  const computer = [{ word: 'Ineffable', bookId: 'A', addedAt: 15, context: 'newer' }, { word: 'ineffable', bookId: 'B', addedAt: 5 }, { word: 'poste', bookId: 'B', addedAt: 30 }];
  let m = mergeWords([tablet, computer], [{}, { 'B|farola': 25 }]);
  assert.deepEqual(m.words.map(w => `${w.bookId}:${w.word}`), ['B:poste', 'A:Ineffable', 'B:ineffable'], 'farola removed on the computer after it was added');
  assert.equal(m.words.find(w => w.bookId === 'A').context, 'newer');
  m = mergeWords([m.words, [{ word: 'farola', bookId: 'B', addedAt: 40 }]], [m.removed]);
  assert.ok(m.words.some(w => w.word === 'farola'), 'looked up again after removal: back');
});

test('journal: only own sessions are published; grown sessions replace old copies', () => {
  const j = buildJournal({ deviceId: 'T', device: 'Tablet', sessions: [{ id: 'a', device: 'T' }, { id: 'b', device: 'C' }, { id: 'c' }], words: [], removed: {} });
  assert.deepEqual(j.sessions.map(s => `${s.id}:${s.device}`), ['a:T', 'c:T']);
  const local = new Map([['x', { id: 'x', end: 10, words: 100 }]]);
  assert.deepEqual(sessionsToStore(local, [{ id: 'x', end: 10, words: 100 }, { id: 'x', end: 20, words: 150 }, { id: 'y', end: 5, words: 1 }]).map(s => s.id), ['x', 'y']);
});

test('sync: two devices exchange stats and words through their journals', async () => {
  const drive = fakeDrive();
  function device(id) {
    const sessions = new Map(); let words = [], removed = {}, seen = {}, uploaded = '';
    return {
      sessions, get words() { return words; }, set words(v) { words = v; }, get removed() { return removed; }, set removed(v) { removed = v; },
      journal: () => ({
        deviceId: id, seen, lastUploaded: uploaded,
        build: async () => buildJournal({ deviceId: id, device: id, sessions: [...sessions.values()], words, removed }),
        apply: async js => { let n = 0; for (const s of sessionsToStore(sessions, js.flatMap(j => j.sessions))) { sessions.set(s.id, s); n++; } const m = mergeWords([words, ...js.map(j => j.words)], [removed, ...js.map(j => j.removed)]); const added = m.words.length - words.length; words = m.words; removed = m.removed; return { sessions: n, words: Math.max(0, added) }; },
        remember: (s, u) => { seen = s; uploaded = u; },
      }),
    };
  }
  const T = device('T'), C = device('C');
  const empty = fakeStore([]);
  const run = d => syncAll({ drive, store: empty, importRemote: async () => {}, askConflict: async () => 'local', device: 'x', journal: d.journal() });
  T.sessions.set('A:1', { id: 'A:1', bookId: 'A', start: 1, end: 2, words: 500, activeMs: 120000, device: 'T' });
  T.words = [{ word: 'ineffable', bookId: 'A', addedAt: 1 }];
  await run(T);
  C.sessions.set('A:9', { id: 'A:9', bookId: 'A', start: 9, end: 10, words: 300, activeMs: 60000, device: 'C' });
  let r = await run(C);
  assert.deepEqual([r.sessions, r.words], [1, 1], 'computer receives the tablet session and word');
  r = await run(T);
  assert.deepEqual([r.sessions, r.words], [1, 0]);
  assert.deepEqual([...T.sessions.keys()].sort(), ['A:1', 'A:9']);
  // remove the word on the computer → gone on the tablet after both sync
  C.words = []; C.removed = { 'A|ineffable': 5 };
  await run(C); await run(T);
  assert.equal(T.words.length, 0);
  const before = drive.files.size; r = await run(T);
  assert.equal(drive.files.size, before, 'no new files on a repeat sync');
  assert.deepEqual([r.sessions, r.words], [0, 0]);
  assert.deepEqual([...drive.files.values()].map(f => f.name).sort(), ['journal-C.json', 'journal-T.json']);
});

test('positions from a device still on the old word rules are translated before comparing', async () => {
  const drive = fakeDrive();
  await drive.create('progress-A.json', new Blob([JSON.stringify({ bookId: 'A', index: 100, updatedAt: 50, device: 'Old tablet' })], { type: 'application/json' }), { stillword: 'progress', bookId: 'A' });
  const store = fakeStore([{ id: 'A', title: 'Book A' }]);
  const seen = [];
  await syncAll({ drive, store, importRemote: async () => {}, askConflict: async () => 'remote', device: 'New', mapRemote: async (id, r) => { seen.push(r.index); return { ...r, index: r.index + 7, tv: 2 }; } });
  assert.deepEqual(seen, [100]);
  assert.equal((await store.getProgress('A')).index, 107);
  const pushed = JSON.parse(await [...drive.files.values()][0].blob.text());
  assert.equal(pushed.index, 100, 'remote file untouched by a pull');
});
