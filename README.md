# MongoDB backups to S3

This job runs `mongodump`, streams a ZIP archive to S3 and removes old
backups after a successful upload. Each run owns a temporary directory.
A failed run cleans up that directory and leaves earlier backups alone.

## Try the pipeline locally

Use Node.js 22 or 24.

```sh
npm ci
npm test
```

The [pipeline tests](test/pipeline.test.js) write temporary BSON fixtures,
create ZIP files and use a stand-in for the S3 client. They run without
MongoDB, AWS credentials or a local `mongodump` installation.

## What can fail

| Situation | Behavior |
| --- | --- |
| The last run is still active | The scheduler skips the tick. |
| The dump fails or contains no BSON files | The job stops before upload or retention. A zero-byte collection file is valid. |
| Two runs choose the same timestamp | The S3 write uses `If-None-Match: *` to prevent replacement. |
| Upload fails | The job cleans up the temporary files and skips retention. |
| The local clock is ahead of S3 | The retention pass excludes the key uploaded by this run. |

[Backup creation](src/backup.js) keeps relative paths such as `shop/items.bson`
and `shop/items.metadata.json`. The [S3 adapter](src/storage.js) follows
pagination and only returns timestamped ZIPs directly under the configured
prefix. [Retention](src/retention.js) checks the S3 modification time and
deletes eligible objects sequentially.

## Run against a database

Install the MongoDB Database Tools and make `mongodump` available on PATH.
Copy `.env.example` to `.env`. Set `MONGO_URI`, `S3_REGION`, `S3_ACCESS_KEY_ID`,
`S3_SECRET_ACCESS_KEY` and `S3_BUCKET`.

| Setting | Default |
| --- | --- |
| `S3_PREFIX` | `backups/` |
| `BACKUP_WORK_DIR` | `dump` |
| `RETENTION_DAYS` | 10 |
| `INTERVAL_HOURS` | 6 |

Use a separate prefix for each job. **`npm start` runs immediately and can
delete expired backups.** Test with a disposable bucket first. The overlap
guard applies to one process. The scheduler starts a new run at each interval.

A successful upload only confirms that S3 accepted the archive. Verify recovery
separately by extracting a copy, restoring it to an isolated MongoDB instance
with `mongorestore` and checking collection counts and indexes.
