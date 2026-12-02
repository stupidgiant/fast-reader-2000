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
