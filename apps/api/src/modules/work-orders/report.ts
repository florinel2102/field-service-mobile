import type { Readable } from 'node:stream';

export type ReportPhoto =
  | { kind: 'stream'; stream: Readable }
  | { kind: 'signed-url'; url: string };

export interface ReportPhotoStorage {
  put(key: string, jpeg: Buffer): Promise<void>;
  get(key: string): Promise<ReportPhoto | null>;
  delete(key: string): Promise<void>;
}

export interface ReportSubmission {
  note: string;
  photo: Buffer;
}

export interface StoredReport {
  note: string;
  photoKey: string;
  completedAt: Date;
}
