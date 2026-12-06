import { spawn } from 'node:child_process';
import { createWriteStream, mkdirSync, rmSync } from 'node:fs';
import archiver from 'archiver';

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

export function zipDirectory(sourceDir, targetFile) {
  return new Promise((resolve, reject) => {
    const output = createWriteStream(targetFile);
    const archive = archiver('zip', { zlib: { level: 9 } });

    output.on('close', () => resolve(targetFile));
    output.on('error', reject);
    archive.on('error', reject);

    archive.pipe(output);
    archive.directory(sourceDir, false);
    archive.finalize();
  });
}

export function backupName(date = new Date()) {
  return `${date.toISOString().slice(0, 19).replace(/[:.]/g, '-')}Z`;
}

export function createBackupRunner({ config, storage, dump = runCommand, zip = zipDirectory, now = () => new Date() }) {
  async function runOnce() {
    const name = backupName(now());
    const zipPath = `${name}.zip`;

    mkdirSync(config.workDir, { recursive: true });

    await dump('mongodump', [`--uri=${config.mongoUri}`, `--out=${config.workDir}`]);
    await zip(config.workDir, zipPath);

    const uploaded = await storage.upload(zipPath, `${config.s3.prefix}${zipPath}`);

    rmSync(config.workDir, { recursive: true, force: true });
    rmSync(zipPath, { force: true });

    return uploaded;
  }

  return { runOnce };
}
