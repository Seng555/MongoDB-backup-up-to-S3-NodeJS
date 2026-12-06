import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { backupName, createBackupRunner } from '../src/backup.js';
import { applyRetention, selectExpired } from '../src/retention.js';

const DAY = 24 * 60 * 60 * 1000;

function config() {
  return { mongoUri: 'mongodb://example/db', workDir: path.join(os.tmpdir(), 'backup-test-dump'), s3: { prefix: 'backups/' } };
}

test('the backup name is sortable and has no spaces or colons', () => {
  const name = backupName(new Date('2026-12-06T09:30:00.000Z'));

  assert.equal(name, '2026-12-06T09-30-00Z');
  assert.doesNotMatch(name, /[ :]/);
});

test('a run dumps, zips, uploads and cleans up in that order', async () => {
  const calls = [];
  const storage = {
    async upload(file, key) {
      calls.push(['upload', file, key]);
      return { key, bytes: 2048 };
    },
  };
  const runner = createBackupRunner({
    config: config(),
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
  assert.equal(calls[0][2], '--out=' + config().workDir);
  assert.equal(result.key, 'backups/2026-12-06T09-30-00Z.zip');
});

test('a failing dump stops before anything is uploaded', async () => {
  let uploaded = 0;
  const runner = createBackupRunner({
    config: config(),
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
