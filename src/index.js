import process from 'node:process';
import { createBackupRunner } from './backup.js';
import { loadConfig } from './config.js';
import { applyRetention } from './retention.js';
import { createStorage } from './storage.js';

const config = loadConfig();
const storage = createStorage(config.s3);
const backup = createBackupRunner({ config, storage });

let running = false;

async function tick() {
  if (running) {
    console.warn('previous backup is still running, skipping this tick');
    return;
  }

  running = true;
  try {
    const { key, bytes } = await backup.runOnce();
    console.log(`uploaded ${key} (${(bytes / 1024 / 1024).toFixed(1)} MB)`);

    const retention = await applyRetention({ storage, days: config.retentionDays, protectedKey: key });
    console.log(`retention: checked ${retention.checked}, deleted ${retention.deleted.length}`);
  } catch (error) {
    console.error(`backup failed: ${error.message}`);
    process.exitCode = 1;
  } finally {
    running = false;
  }
}

let timer;
let stopping = false;

function shutdown(signal) {
  console.log(`${signal} received, stopping scheduler`);
  stopping = true;
  clearInterval(timer);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

await tick();
if (!stopping) timer = setInterval(tick, config.intervalMs);
