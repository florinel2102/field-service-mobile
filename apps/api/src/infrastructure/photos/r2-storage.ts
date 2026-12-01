import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { ReportPhotoStorage } from '../../modules/work-orders/report.ts';

interface R2Options {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}

const photoUrlLifetimeSeconds = 5 * 60;

export function createR2ReportPhotoStorage({ endpoint, bucket, accessKeyId, secretAccessKey }: R2Options): ReportPhotoStorage {
  const client = new S3Client({
    endpoint,
    region: 'auto',
    forcePathStyle: true,
    credentials: { accessKeyId, secretAccessKey },
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });

  return {
    async put(key, jpeg) {
      await client.send(new PutObjectCommand({
        Bucket: bucket, Key: key, Body: jpeg, ContentType: 'image/jpeg', CacheControl: 'private, no-store',
      }));
    },
    async get(key) {
      const command = new GetObjectCommand({ Bucket: bucket, Key: key });
      const url = await getSignedUrl(client, command, { expiresIn: photoUrlLifetimeSeconds });
      return { kind: 'signed-url', url };
    },
    async delete(key) {
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    },
  };
}
