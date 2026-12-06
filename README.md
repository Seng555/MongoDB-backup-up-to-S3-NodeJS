# MongoDB backup to S3

A scheduled job that dumps a MongoDB database with `mongodump`, zips the output, uploads it
to an S3 bucket and removes copies older than the retention window.

I wrote this because the server it runs on has a small disk. The dump has to be compressed,
pushed out and deleted in the same run, otherwise the next run fills the volume.

## What a run does

```
mongodump --uri=<MONGO_URI> --out=dump
zip dump -> <timestamp>.zip
upload <timestamp>.zip to s3://<bucket>/<prefix>
delete the dump directory and the zip
delete every object under the prefix older than RETENTION_DAYS
```

The timestamp is an ISO instant with colons replaced, so the object keys sort
chronologically: `2026-12-06T09-30-00Z.zip`.

## Setup

Node 20.11 or newer, plus `mongodump` on the PATH (the MongoDB tools package, not the driver).

```bash
npm install
cp .env.example .env
npm start
```

Required values are `MONGO_URI`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` and
`S3_BUCKET`. Optional ones are `S3_PREFIX` (default `backups/`), `BACKUP_WORK_DIR` (default
`dump`), `RETENTION_DAYS` (default 10) and `INTERVAL_HOURS` (default 6).

The process runs once at start and then on the interval. `ecosystem.config.js` is there for
pm2 if the box already uses it.

## Layout

```
src/config.js     env validation, one error listing every missing key
src/backup.js     dump, zip and upload a single run; the shell and zip steps are injectable
src/storage.js    S3 upload, paginated listing and delete
src/retention.js  decides which object keys are past the window
src/index.js      scheduler with an overlap guard and graceful shutdown
test/             naming, run order, failure handling, retention and config
```

## Tests

```bash
npm test
```

`mongodump`, the zip step and S3 are replaced with fakes, so the suite runs without a
database, a bucket or a network. It checks that a failed dump never reaches the upload, that
the cleanup happens after the upload, that an empty bucket is not an error, and that only
objects past the window are deleted.

## Decisions and limits

- The scheduler skips a tick when the previous run is still going. A dump that takes longer
  than the interval would otherwise stack up and run out of disk.
- Uploads use a stream rather than reading the whole archive into memory. The original read
  the file in one call, which gets expensive as the database grows.
- Deletes are sequential on purpose. A burst of `DeleteObject` calls on a bucket with many
  old copies is easy to rate limit.
- Only `mongodump` failures and upload failures are reported. There is no retry: the next
  tick is the retry, and a failed run leaves the previous copy in place.
- Restoring is out of scope. Use `aws s3 cp` to pull a zip, then `unzip` and `mongorestore`.
