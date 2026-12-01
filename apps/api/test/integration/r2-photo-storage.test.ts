import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { buffer } from 'node:stream/consumers';
import { test } from 'node:test';
import { createR2ReportPhotoStorage } from '../../src/infrastructure/photos/r2-storage.ts';

test('R2 storage signs uploads and deletes and issues a short-lived GET URL', async (t) => {
  const requests: { method?: string; url?: string; authorization?: string; contentType?: string; cacheControl?: string }[] = [];
  let object: Buffer | undefined;
  const server = createServer(async (request, response) => {
    requests.push({
      method: request.method, url: request.url, authorization: request.headers.authorization,
      contentType: request.headers['content-type'], cacheControl: request.headers['cache-control'],
    });
    switch (request.method) {
      case 'PUT':
        object = await buffer(request);
        return response.writeHead(200).end();
      case 'GET':
        if (object) return response.writeHead(200, { 'Content-Type': 'image/jpeg' }).end(object);
        return response.writeHead(404, { 'Content-Type': 'application/xml' })
          .end('<Error><Code>NoSuchKey</Code><Message>Missing object</Message></Error>');
      case 'DELETE':
        object = undefined;
        return response.writeHead(204).end();
      default:
        return response.writeHead(400).end();
    }
  });
  t.after(() => new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const endpoint = `http://127.0.0.1:${address.port}`;
  const photos = createR2ReportPhotoStorage({
    endpoint, bucket: 'private-demo',
    accessKeyId: 'local-test-access-key', secretAccessKey: 'local-test-secret',
  });

  const key = '84a285a1-02e7-4224-9006-2893fa7415c2.jpg';
  const bytes = Buffer.from('test photo bytes');
  await photos.put(key, bytes);
  const download = await photos.get(key);
  assert.equal(download?.kind, 'signed-url');
  assert.deepEqual(requests.map(({ method }) => method), ['PUT']);
  const url = new URL(download.url);
  assert.equal(url.origin, endpoint);
  assert.equal(url.pathname, `/private-demo/${key}`);
  assert.equal(url.searchParams.get('X-Amz-Algorithm'), 'AWS4-HMAC-SHA256');
  assert.equal(url.searchParams.get('X-Amz-Expires'), '300');
  assert.match(url.searchParams.get('X-Amz-Credential') ?? '', /^local-test-access-key\/\d{8}\/auto\/s3\/aws4_request$/);
  assert.match(url.searchParams.get('X-Amz-Signature') ?? '', /^[0-9a-f]{64}$/);
  const response = await fetch(url);
  assert.equal(response.status, 200);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
  await photos.delete(key);
  const missing = await fetch(url);
  assert.equal(missing.status, 404);
  await missing.text();

  assert.deepEqual(requests.map(({ method }) => method), ['PUT', 'GET', 'DELETE', 'GET']);
  assert.equal(requests[0].contentType, 'image/jpeg');
  assert.equal(requests[0].cacheControl, 'private, no-store');
  for (const request of requests) {
    assert.equal(request.url?.split('?')[0], url.pathname);
    if (request.method === 'GET') {
      assert.equal(request.authorization, undefined);
      assert.equal(request.url, `${url.pathname}${url.search}`);
    } else {
      assert.match(request.authorization ?? '', /^AWS4-HMAC-SHA256 Credential=local-test-access-key\//);
    }
  }
});
