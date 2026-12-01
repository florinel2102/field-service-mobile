import type { FastifyPluginAsync } from 'fastify';
import { objectIdPattern, requireRole } from '../auth/require-role.ts';
import type { FindUserById } from '../auth/sign-in.ts';
import type { WorkOrderDetail } from './model.ts';
import { readReportUpload } from './report-upload.ts';
import type { WorkOrderService } from './service.ts';

const orderRoute = {
  schema: {
    params: {
      type: 'object',
      required: ['id'],
      properties: { id: { type: 'string', pattern: objectIdPattern.source } },
    },
  },
};

function toDetailResponse(order: WorkOrderDetail) {
  return {
    ...order,
    report: order.report && { ...order.report, photoPath: `/api/v1/work-orders/${order.id}/report/photo` },
  };
}

export const workOrderRoutes: FastifyPluginAsync<{ workOrders: WorkOrderService; findUserById: FindUserById }> = async (
  app, { workOrders, findUserById },
) => {
  app.addHook('onRequest', requireRole('technician', findUserById));

  app.get('/', { prefixTrailingSlash: 'no-slash' }, async (request) => ({
    workOrders: await workOrders.list(request.user.sub),
  }));

  app.get<{ Params: { id: string } }>('/:id', orderRoute, async (request, reply) => {
    const order = await workOrders.get(request.params.id, request.user.sub);
    if (!order) return reply.code(404).send({ message: 'Work order not found' });
    return toDetailResponse(order);
  });

  app.post<{ Params: { id: string } }>('/:id/start', orderRoute, async (request, reply) => {
    const result = await workOrders.start(request.params.id, request.user.sub);
    if (result.status === 'started') return toDetailResponse(result.workOrder);
    if (result.status === 'not_found') return reply.code(404).send({ message: 'Work order not found' });
    return reply.code(409).send({ message: 'Work order cannot be started' });
  });

  app.post<{ Params: { id: string } }>('/:id/complete', orderRoute, async (request, reply) => {
    const input = await readReportUpload(request);
    if ('statusCode' in input) return reply.code(input.statusCode).send({ message: input.message });

    try {
      const result = await workOrders.complete(request.params.id, request.user.sub, input);
      if (result.status === 'completed') return toDetailResponse(result.workOrder);
      if (result.status === 'not_found') return reply.code(404).send({ message: 'Work order not found' });
      return reply.code(409).send({ message: 'Work order cannot be completed' });
    } catch (error) {
      request.log.error({ err: error }, 'Report completion failed');
      return reply.code(503).send({ message: 'The report could not be saved' });
    }
  });

  app.get<{ Params: { id: string } }>('/:id/report/photo', orderRoute, async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    try {
      const photo = await workOrders.openReportPhoto(request.params.id, request.user.sub);
      if (!photo) return reply.code(404).send({ message: 'Report photo not found' });
      if (photo.kind === 'signed-url') return reply.redirect(photo.url);
      return reply.type('image/jpeg').header('X-Content-Type-Options', 'nosniff').send(photo.stream);
    } catch (error) {
      request.log.error({ err: error }, 'Report photo read failed');
      return reply.code(503).send({ message: 'The report photo is unavailable' });
    }
  });
};
