import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

const keyLength = 64;
const dummyHash = `${'00'.repeat(16)}:${'00'.repeat(keyLength)}`;

function deriveKey(password: string, salt: Buffer) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, keyLength, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await deriveKey(password, salt);
  return `${salt.toString('hex')}:${hash.toString('hex')}`;
}

export async function verifyPassword(password: string, passwordHash = dummyHash): Promise<boolean> {
  const [salt, hash = ''] = passwordHash.split(':');
  const expected = Buffer.from(hash, 'hex');
  const actual = await deriveKey(password, Buffer.from(salt, 'hex'));
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
