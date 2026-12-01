import jwt from '@fastify/jwt';
import multipart from '@fastify/multipart';
import Fastify from 'fastify';
import { authRoutes, type AuthRoutesOptions } from './modules/auth/routes.ts';
import type { FindUserById } from './modules/auth/sign-in.ts';
import { dispatchRoutes } from './modules/dispatch/routes.ts';
import type { DispatchService } from './modules/dispatch/service.ts';
import { workOrderRoutes } from './modules/work-orders/routes.ts';
import type { WorkOrderService } from './modules/work-orders/service.ts';

interface AppConfig {
  jwtSecret: string;
  logger?: boolean;
}

interface AppDependencies {
  auth: AuthRoutesOptions & { findUserById: FindUserById };
  dispatch: DispatchService;
  workOrders: WorkOrderService;
  checkDatabase: () => Promise<void>;
}

export function buildApp(config: AppConfig, dependencies: AppDependencies) {
  const { auth, dispatch, workOrders, checkDatabase } = dependencies;
  const app = Fastify({ logger: config.logger ?? true });
  app.decorateRequest('account', null);
  app.register(jwt, {
    secret: config.jwtSecret,
    sign: { algorithm: 'HS256' },
    verify: { algorithms: ['HS256'], requiredClaims: ['sub', 'exp'] },
  });
  app.register(multipart);
  app.register(authRoutes, { signIn: auth.signIn, prefix: '/api/v1/auth' });
  app.register(workOrderRoutes, { workOrders, findUserById: auth.findUserById, prefix: '/api/v1/work-orders' });
  app.register(dispatchRoutes, { dispatch, findUserById: auth.findUserById, prefix: '/api/v1/dispatch' });

  app.get('/health', async (request, reply) => {
    try {
      await checkDatabase();
      return { status: 'ok' };
    } catch (error) {
      request.log.warn({ err: error }, 'MongoDB health check failed');
      return reply.code(503).send({ status: 'unavailable' });
    }
  });

  return app;
}
