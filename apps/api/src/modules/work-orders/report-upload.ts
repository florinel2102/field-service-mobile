import type { FastifyRequest } from 'fastify';
import sharp from 'sharp';
import type { ReportSubmission } from './report.ts';

const maxPhotoSize = 5 * 1024 * 1024;
const maxNoteLength = 1_000;

type UploadError = { statusCode: 400 | 413 | 415; message: string };

async function isJpeg(bytes: Buffer) {
  try {
    const image = sharp(bytes, { failOn: 'warning' });
    if ((await image.metadata()).format !== 'jpeg') return false;
    await image.stats();
    return true;
  } catch {
    return false;
  }
}

export async function readReportUpload(request: FastifyRequest): Promise<ReportSubmission | UploadError> {
  if (!request.isMultipart()) return { statusCode: 415, message: 'Use multipart/form-data for the report' };

  let note: string | undefined;
  let photo: Buffer | undefined;
  let photoType: string | undefined;
  let validParts = true;
  const invalidParts = { statusCode: 400, message: 'Provide one note and one photo' } as const;

  try {
    for await (const part of request.parts({
      limits: { fields: 1, files: 1, parts: 2, fieldSize: 8_192, fileSize: maxPhotoSize + 1 },
    })) {
      if (part.type === 'file') {
        photo = await part.toBuffer();
        photoType = part.mimetype;
        validParts = validParts && part.fieldname === 'photo';
      } else if (part.fieldname === 'note' && !part.valueTruncated && typeof part.value === 'string') {
        note = part.value.trim();
      } else {
        validParts = false;
      }
    }
  } catch (error) {
    if (error instanceof request.server.multipartErrors.RequestFileTooLargeError) {
      return { statusCode: 413, message: 'The photo must be at most 5 MiB' };
    }
    return invalidParts;
  }

  if (!validParts || note === undefined || photo === undefined) return invalidParts;
  if (note.length === 0 || Array.from(note).length > maxNoteLength) {
    return { statusCode: 400, message: 'The note must contain 1 to 1,000 characters' };
  }
  if (photo.length > maxPhotoSize) return { statusCode: 413, message: 'The photo must be at most 5 MiB' };
  if (photoType !== 'image/jpeg' || !await isJpeg(photo)) {
    return { statusCode: 415, message: 'The photo must be a valid JPEG' };
  }
  return { note, photo };
}
