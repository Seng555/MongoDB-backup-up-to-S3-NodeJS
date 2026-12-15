import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import yazl from 'yazl';

export function runCommand(command, args, { spawnImpl = spawn } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawnImpl(command, args, { stdio: ['ignore', 'inherit', 'inherit'] });
    child.on('error', (error) => reject(new Error(`${command} could not start: ${error.message}`)));
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} exited with code ${code}`));
    });
  });
}

async function collectFiles(root, folder = '') {
  const entries = await readdir(join(root, folder), { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const name = folder ? folder + '/' + entry.name : entry.name;
    if (entry.isDirectory()) files.push(...await collectFiles(root, name));
    else if (entry.isFile()) files.push(name);
    else throw new Error('unexpected non-regular file in dump');
  }
  return files;
}

export async function zipDirectory(sourceDir, targetFile) {
  const files = await collectFiles(sourceDir);
  // An empty collection still produces a BSON file, possibly zero bytes long.
  if (!files.some((name) => name.endsWith('.bson'))) {
    throw new Error('mongodump produced no BSON files');
  }

  const archive = new yazl.ZipFile();
  archive.on('error', (error) => archive.outputStream.destroy(error));
  for (const name of files) archive.addFile(join(sourceDir, name), name);
  const output = createWriteStream(targetFile, { flags: 'wx', mode: 0o600 });
  const finished = pipeline(archive.outputStream, output);
  archive.end();
  await finished;
  return targetFile;
}

export function backupName(date = new Date()) {
  return `${date.toISOString().slice(0, 19).replace(/[:.]/g, '-')}Z`;
}

export function createBackupRunner({ config, storage, dump = runCommand, zip = zipDirectory, now = () => new Date() }) {
  async function runOnce() {
    const filename = backupName(now()) + '.zip';
    const parent = resolve(config.workDir);
    await mkdir(parent, { recursive: true });
    const runDir = await mkdtemp(join(parent, 'backup-'));
    const dumpDir = join(runDir, 'dump');
    const zipPath = join(runDir, filename);
    try {
      await dump('mongodump', ['--uri=' + config.mongoUri, '--out=' + dumpDir]);
      await zip(dumpDir, zipPath);
      return await storage.upload(zipPath, config.s3.prefix + filename);
    } finally {
      // Only this run owns runDir. The configured parent may contain other files.
      await rm(runDir, { recursive: true, force: true });
    }
  }

  return { runOnce };
}
