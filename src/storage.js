import { createReadStream, statSync } from 'node:fs';
import { ListObjectsV2Command, PutObjectCommand, DeleteObjectCommand, S3Client } from '@aws-sdk/client-s3';

export function createStorage(s3Config, { client } = {}) {
  const s3 =
    client ??
    new S3Client({
      region: s3Config.region,
      credentials: { accessKeyId: s3Config.accessKeyId, secretAccessKey: s3Config.secretAccessKey },
    });

  return {
    async upload(filePath, key) {
      const body = createReadStream(filePath);
      await s3.send(new PutObjectCommand({ Bucket: s3Config.bucket, Key: key, Body: body }));
      return { key, bytes: statSync(filePath).size };
    },

    async list() {
      const keys = [];
      let token;

      do {
        const page = await s3.send(
          new ListObjectsV2Command({ Bucket: s3Config.bucket, Prefix: s3Config.prefix, ContinuationToken: token }),
        );
        for (const item of page.Contents ?? []) keys.push({ key: item.Key, lastModified: item.LastModified });
        token = page.IsTruncated ? page.NextContinuationToken : undefined;
      } while (token);

      return keys;
    },

    async remove(key) {
      await s3.send(new DeleteObjectCommand({ Bucket: s3Config.bucket, Key: key }));
    },
  };
}
