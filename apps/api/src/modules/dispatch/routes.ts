import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { objectIdPattern, requireRole } from '../auth/require-role.ts';
import type { FindUserById } from '../auth/sign-in.ts';
import type { ManagerContext } from './model.ts';
import type { DispatchService } from './service.ts';

const requestRoute = {
  schema: {
    params: {
      type: 'object',
      required: ['id'],
      properties: { id: { type: 'string', pattern: objectIdPattern.source } },
    },
  },
};

interface AssignmentBody {
  technicianId: string;
}

const assignmentRoute = {
  schema: {
    ...requestRoute.schema,
    body: {
      type: 'object',
      required: ['technicianId'],
      additionalProperties: false,
      properties: { technicianId: { type: 'string', pattern: objectIdPattern.source } },
    },
  },
};

function managerContext(request: FastifyRequest): ManagerContext {
  const { account } = request;
  if (!account?.companyId) throw new Error('Missing authenticated manager context');
  return { id: account.id, companyId: account.companyId };
}

export const dispatchRoutes: FastifyPluginAsync<{ dispatch: DispatchService; findUserById: FindUserById }> = async (
  app, { dispatch, findUserById },
) => {
  app.addHook('onRequest', requireRole('manager', findUserById));

  app.get('/inbox', async () => ({ requests: await dispatch.listAvailableRequests() }));

  app.get('/company', async (request) => dispatch.listCompanyWork(managerContext(request).companyId));

  app.get('/technicians', async (request) => ({
    technicians: await dispatch.listCompanyTechnicians(managerContext(request).companyId),
  }));

  app.get<{ Params: { id: string } }>('/company/:id', requestRoute, async (request, reply) => {
    const order = await dispatch.getCompanyWork(request.params.id, managerContext(request).companyId);
    if (!order) return reply.code(404).send({ message: 'Work order not found' });
    return order;
  });

  app.post<{ Params: { id: string } }>('/:id/claim', requestRoute, async (request, reply) => {
    const result = await dispatch.claim(request.params.id, managerContext(request));
    if (result.status === 'claimed') return result.request;
    if (result.status === 'not_found') return reply.code(404).send({ message: 'Request not found' });
    return reply.code(409).send({ message: 'Request is no longer available' });
  });

  app.post<{ Params: { id: string }; Body: AssignmentBody }>('/:id/assign', assignmentRoute, async (request, reply) => {
    const result = await dispatch.assign(request.params.id, managerContext(request), request.body.technicianId);
    if (result.status === 'assigned') return result.order;
    if (result.status === 'technician_not_found') return reply.code(404).send({ message: 'Technician not found' });
    if (result.status === 'not_found') return reply.code(404).send({ message: 'Work order not found' });
    return reply.code(409).send({ message: 'Work order cannot be assigned' });
  });
};
