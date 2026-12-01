import type { ReportPhotoStorage } from '../../modules/work-orders/report.ts';
import { createFileReportPhotoStorage } from './file-storage.ts';
import { createR2ReportPhotoStorage } from './r2-storage.ts';

export function createReportPhotoStorage(env: NodeJS.ProcessEnv): ReportPhotoStorage {
  const driver = env.PHOTO_STORAGE_DRIVER ?? 'local';
  if (driver === 'local') return createFileReportPhotoStorage(env.PHOTO_STORAGE_DIR ?? '.data/photos');
  if (driver !== 'r2') throw new Error('Set PHOTO_STORAGE_DRIVER to local or r2.');

  const { R2_ENDPOINT: endpoint, R2_BUCKET: bucket, R2_ACCESS_KEY_ID: accessKeyId,
    R2_SECRET_ACCESS_KEY: secretAccessKey } = env;
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    throw new Error('R2 storage requires R2_ENDPOINT, R2_BUCKET, R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY.');
  }
  if (!URL.canParse(endpoint) || new URL(endpoint).protocol !== 'https:') {
    throw new Error('Set R2_ENDPOINT to the HTTPS S3 API endpoint for the bucket.');
  }
  return createR2ReportPhotoStorage({ endpoint, bucket, accessKeyId, secretAccessKey });
}
