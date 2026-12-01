import { mkdir, open, rename, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { ReportPhotoStorage } from '../../modules/work-orders/report.ts';

export function createFileReportPhotoStorage(directory: string): ReportPhotoStorage {
  const root = resolve(directory);

  function photoPath(key: string) {
    if (!/^[0-9a-f-]{36}\.jpg$/.test(key)) throw new Error('Invalid report photo key');
    return resolve(root, key);
  }

  return {
    async put(key, jpeg) {
      const path = photoPath(key);
      const temporary = `${path}.part`;
      await mkdir(root, { recursive: true, mode: 0o700 });
      try {
        await writeFile(temporary, jpeg, { flag: 'wx', mode: 0o600 });
        await rename(temporary, path);
      } catch (error) {
        await rm(temporary, { force: true }).catch(() => {});
        throw error;
      }
    },
    async get(key) {
      try {
        const file = await open(photoPath(key), 'r');
        return { kind: 'stream', stream: file.createReadStream() };
      } catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null;
        throw error;
      }
    },
    async delete(key) {
      await rm(photoPath(key), { force: true });
    },
  };
}
