import { buildApp } from './app.ts';
import { createMongoClient } from './infrastructure/mongo/client.ts';
import { createReportPhotoStorage } from './infrastructure/photos/storage.ts';
import { createUserRepository } from './modules/auth/mongo-repository.ts';
import { verifyPassword } from './modules/auth/passwords.ts';
import { createSignIn } from './modules/auth/sign-in.ts';
import { createDispatchRepository } from './modules/dispatch/mongo-repository.ts';
import { createDispatchService } from './modules/dispatch/service.ts';
import { createWorkOrderRepository } from './modules/work-orders/mongo-repository.ts';
import { createWorkOrderService } from './modules/work-orders/service.ts';

const jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret || Buffer.byteLength(jwtSecret) < 32) {
  throw new Error('Set JWT_SECRET to a secret of at least 32 bytes. See README.md.');
}

const mongo = createMongoClient();
const { findUserByEmail, findUserById } = createUserRepository(mongo);
const dispatch = createDispatchService(createDispatchRepository(mongo));
const photos = createReportPhotoStorage(process.env);
const workOrders = createWorkOrderService(createWorkOrderRepository(mongo), photos);

const app = buildApp(
  { jwtSecret },
  {
    auth: { signIn: createSignIn(findUserByEmail, verifyPassword), findUserById },
    dispatch,
    workOrders,
    checkDatabase: async () => {
      await mongo.connect();
      await mongo.db().command({ ping: 1 }, { signal: AbortSignal.timeout(2_000) });
    },
  },
);

app.addHook('onClose', () => mongo.close());

async function shutdown() {
  try {
    await app.close();
  } catch (error) {
    app.log.error(error);
    process.exitCode = 1;
  }
}

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);

try {
  await app.listen({
    host: process.env.HOST ?? '127.0.0.1',
    port: Number(process.env.PORT ?? 3000),
  });
} catch (error) {
  app.log.error(error);
  process.exitCode = 1;
  await shutdown();
}
