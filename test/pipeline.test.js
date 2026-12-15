import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import { mkdtemp, rm, writeFile, readdir, readFile, mkdir } from 'node:fs/promises';
import { createStorage } from '../src/storage.js';
import path from 'node:path';
import { backupName, createBackupRunner } from '../src/backup.js';
import { applyRetention, selectExpired } from '../src/retention.js';

const DAY = 24 * 60 * 60 * 1000;

async function config(t) {
  const workDir = await mkdtemp(path.join(os.tmpdir(), 'backup-test-'));
  t.after(() => rm(workDir, { recursive: true, force: true }));
  return { mongoUri: 'mongodb://example/db', workDir, s3: { prefix: 'backups/' } };
}

test('the backup name is sortable and has no spaces or colons', () => {
  const name = backupName(new Date('2026-12-06T09:30:00.000Z'));

  assert.equal(name, '2026-12-06T09-30-00Z');
  assert.doesNotMatch(name, /[ :]/);
});

test('a run dumps, zips, uploads and cleans up in that order', async (t) => {
  const settings = await config(t);
  const calls = [];
  const storage = {
    async upload(file, key) {
      calls.push(['upload', file, key]);
      return { key, bytes: 2048 };
    },
  };
  const runner = createBackupRunner({
    config: settings,
    storage,
    dump: async (command, args) => calls.push(['dump', command, args[1]]),
    zip: async (dir, file) => calls.push(['zip', dir, file]),
    now: () => new Date('2026-12-06T09:30:00.000Z'),
  });

  const result = await runner.runOnce();

  assert.deepEqual(
    calls.map((call) => call[0]),
    ['dump', 'zip', 'upload'],
  );
  assert.equal(calls[0][2], '--out=' + calls[1][1]);
  assert.equal(path.dirname(path.dirname(calls[1][1])), settings.workDir);
  assert.deepEqual(await readdir(settings.workDir), []);
  assert.equal(result.key, 'backups/2026-12-06T09-30-00Z.zip');
});

test('a failing dump stops before anything is uploaded', async (t) => {
  const settings = await config(t);
  let uploaded = 0;
  const runner = createBackupRunner({
    config: settings,
    storage: { async upload() { uploaded++; } },
    dump: async () => {
      throw new Error('mongodump exited with code 1');
    },
    zip: async () => {},
  });

  await assert.rejects(() => runner.runOnce(), /mongodump exited/);
  assert.equal(uploaded, 0);
});

test('retention picks only copies older than the window', () => {
  const now = new Date('2026-12-06T00:00:00.000Z');
  const entries = [
    { key: 'backups/fresh.zip', lastModified: new Date(now.getTime() - DAY) },
    { key: 'backups/old.zip', lastModified: new Date(now.getTime() - 11 * DAY) },
    { key: 'backups/older.zip', lastModified: new Date(now.getTime() - 30 * DAY) },
  ];

  const expired = selectExpired(entries, { days: 10, now });

  assert.deepEqual(expired.map((entry) => entry.key), ['backups/old.zip', 'backups/older.zip']);
});

test('retention ignores entries without a date and deletes sequentially', async () => {
  const removed = [];
  const storage = {
    async list() {
      return [
        { key: 'a.zip', lastModified: undefined },
        { key: 'b.zip', lastModified: new Date('2020-01-01T00:00:00.000Z') },
      ];
    },
    async remove(key) {
      removed.push(key);
    },
  };

  const result = await applyRetention({ storage, days: 10, now: new Date('2026-12-06T00:00:00.000Z'), log: { info() {} } });

  assert.deepEqual(removed, ['b.zip']);
  assert.deepEqual(result, { checked: 2, deleted: ['b.zip'] });
});

test('a failed upload removes only its own dump and archive', async (t) => {
  const settings = await config(t);
  await writeFile(path.join(settings.workDir, 'keep.txt'), 'existing data');
  const runner = createBackupRunner({
    config: settings,
    async dump(_, args) {
      const folder = args[1].slice('--out='.length);
      await mkdir(folder);
      await writeFile(path.join(folder, 'data.bson'), 'test');
    },
    storage: {
      async upload(file) {
        assert.equal((await readFile(file)).subarray(0, 2).toString(), 'PK');
        throw new Error('upload failed');
      },
    },
  });
  await assert.rejects(runner.runOnce(), /upload failed/);
  assert.deepEqual(await readdir(settings.workDir), ['keep.txt']);
});

test('retention sees only this job’s archives across all S3 pages', async () => {
  const filename = '2026-01-01T12-00-00Z.zip';
  const client = {
    async send({ input }) {
      if (input.ContinuationToken === 'page2') return { Contents: [{ Key: 'backups/' + filename }] };
      return {
        IsTruncated: true,
        NextContinuationToken: 'page2',
        Contents: [{ Key: 'backups/other.zip' }, { Key: 'backups/nested/' + filename }, { Key: filename }],
      };
    },
  };
  const storage = createStorage({ bucket: 'bucket', prefix: 'backups/' }, { client });
  assert.deepEqual((await storage.list()).map(({ key }) => key), ['backups/' + filename]);
});

test('an empty or metadata-only dump cannot trigger upload', async (t) => {
  const settings = await config(t);
  for (const withMetadata of [false, true]) {
    const runner = createBackupRunner({
      config: settings,
      async dump(_, args) {
        const folder = args[1].slice('--out='.length);
        await mkdir(folder);
        if (withMetadata) await writeFile(path.join(folder, 'items.metadata.json'), '{}');
      },
      storage: { upload() { assert.fail('unexpected upload'); } },
    });
    await assert.rejects(runner.runOnce(), /no BSON/i);
    assert.deepEqual(await readdir(settings.workDir), []);
  }
});

test('nested collections and metadata are stored with portable relative paths', async (t) => {
  const settings = await config(t);
  const runner = createBackupRunner({
    config: settings,
    async dump(_, args) {
      const db = path.join(args[1].slice('--out='.length), 'shop');
      await mkdir(db, { recursive: true });
      await writeFile(path.join(db, 'items.bson'), '');
      await writeFile(path.join(db, 'items.metadata.json'), '{}');
    },
    storage: {
      async upload(file) {
        const data = await readFile(file);
        assert.ok(data.includes('shop/items.bson'));
        assert.ok(data.includes('shop/items.metadata.json'));
        assert.ok(!data.includes(settings.workDir));
      },
    },
  });
  await runner.runOnce();
});

test('two runs in the same second cannot overwrite one another on S3', async (t) => {
  const settings = await config(t);
  const file = path.join(settings.workDir, 'archive.zip');
  await writeFile(file, 'test');
  const storage = createStorage({ bucket: 'test' }, {
    client: {
      async send({ input }) {
        for await (const chunk of input.Body) assert.equal(chunk.toString(), 'test');
        assert.equal(input.IfNoneMatch, '*');
      },
    },
  });
  assert.deepEqual(await storage.upload(file, 'backup.zip'), { key: 'backup.zip', bytes: 4 });
});

test('retention protects this run even if the local clock is ahead of S3', async () => {
  const old = new Date('2020-01-01');
  const removed = [];
  const storage = {
    async list() { return ['previous.zip', 'current.zip'].map(key => ({ key, lastModified: old })); },
    async remove(key) { removed.push(key); },
  };
  await applyRetention({ storage, days: 1, protectedKey: 'current.zip', now: new Date('2026-01-01'), log: { info() {} } });
  assert.deepEqual(removed, ['previous.zip']);
});
