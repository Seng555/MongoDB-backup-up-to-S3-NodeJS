import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.js';

const complete = {
  MONGO_URI: 'mongodb://localhost:27017/app',
  S3_REGION: 'ap-southeast-1',
  S3_ACCESS_KEY_ID: 'key',
  S3_SECRET_ACCESS_KEY: 'secret',
  S3_BUCKET: 'bucket',
};

test('lists every missing variable at once', () => {
  assert.throws(() => loadConfig({}), {
    message: /Missing configuration: MONGO_URI, S3_REGION, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY, S3_BUCKET/,
  });
});

test('defaults suit a six hourly run with ten days of copies', () => {
  const config = loadConfig(complete);

  assert.equal(config.retentionDays, 10);
  assert.equal(config.intervalMs, 6 * 60 * 60 * 1000);
  assert.equal(config.workDir, 'dump');
  assert.equal(config.s3.prefix, 'backups/');
});

test('rejects numbers that would break the schedule', () => {
  assert.throws(() => loadConfig({ ...complete, RETENTION_DAYS: '0' }), /RETENTION_DAYS/);
  assert.throws(() => loadConfig({ ...complete, INTERVAL_HOURS: 'often' }), /INTERVAL_HOURS/);
});

test('rejects blank prefixes and overflowing timers', () => {
  assert.throws(() => loadConfig({ ...complete, S3_PREFIX: '  ' }), /S3_PREFIX/);
  assert.throws(() => loadConfig({ ...complete, INTERVAL_HOURS: '1000' }), /INTERVAL_HOURS/);
});
