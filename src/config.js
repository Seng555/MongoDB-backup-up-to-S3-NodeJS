import process from 'node:process';
import { config as loadDotenv } from 'dotenv';

loadDotenv();

const REQUIRED = ['MONGO_URI', 'S3_REGION', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY', 'S3_BUCKET'];

export function loadConfig(source = process.env) {
  const missing = REQUIRED.filter((key) => !String(source[key] ?? '').trim());
  if (missing.length > 0) {
    throw new Error(`Missing configuration: ${missing.join(', ')}. Copy .env.example to .env and fill it in.`);
  }

  const retentionDays = Number(source.RETENTION_DAYS ?? 10);
  if (!Number.isFinite(retentionDays) || retentionDays <= 0) {
    throw new Error('RETENTION_DAYS must be a positive number');
  }

  const intervalHours = Number(source.INTERVAL_HOURS ?? 6);
  if (!Number.isFinite(intervalHours) || intervalHours <= 0) {
    throw new Error('INTERVAL_HOURS must be a positive number');
  }

  return {
    mongoUri: source.MONGO_URI,
    workDir: source.BACKUP_WORK_DIR ?? 'dump',
    retentionDays,
    intervalMs: intervalHours * 60 * 60 * 1000,
    s3: {
      region: source.S3_REGION,
      accessKeyId: source.S3_ACCESS_KEY_ID,
      secretAccessKey: source.S3_SECRET_ACCESS_KEY,
      bucket: source.S3_BUCKET,
      prefix: source.S3_PREFIX ?? 'backups/',
    },
  };
}
