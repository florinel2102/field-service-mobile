import { randomUUID } from 'node:crypto';
import { completeWorkOrderTransition, type WorkOrderDetail } from './model.ts';
import type { createWorkOrderRepository } from './mongo-repository.ts';
import type { ReportPhotoStorage, ReportSubmission } from './report.ts';

type StartResult =
  | { status: 'started'; workOrder: WorkOrderDetail }
  | { status: 'not_found' | 'conflict' };

type CompleteResult =
  | { status: 'completed'; workOrder: WorkOrderDetail }
  | { status: 'not_found' | 'conflict' };

export type WorkOrderService = ReturnType<typeof createWorkOrderService>;

export function createWorkOrderService(
  repository: ReturnType<typeof createWorkOrderRepository>, photos: ReportPhotoStorage,
) {
  return {
    list: repository.listAssignedWorkOrders,
    get: repository.getAssignedWorkOrder,

    async start(id: string, technicianId: string): Promise<StartResult> {
      const workOrder = await repository.tryStartAssignedWorkOrder(id, technicianId, new Date());
      if (workOrder) return { status: 'started', workOrder };

      const existing = await repository.getAssignedWorkOrder(id, technicianId);
      return { status: existing ? 'conflict' : 'not_found' };
    },

    async complete(id: string, technicianId: string, { note, photo }: ReportSubmission): Promise<CompleteResult> {
      const current = await repository.getAssignedWorkOrder(id, technicianId);
      if (!current) return { status: 'not_found' };
      if (current.status !== completeWorkOrderTransition.from) return { status: 'conflict' };

      const photoKey = `${randomUUID()}.jpg`;
      await photos.put(photoKey, photo);

      // A database error can arrive after the update committed. Only clean up on a definite miss.
      const workOrder = await repository.tryCompleteAssignedWorkOrder(id, technicianId, {
        note, photoKey, completedAt: new Date(),
      });
      if (workOrder) return { status: 'completed', workOrder };

      await photos.delete(photoKey);
      const existing = await repository.getAssignedWorkOrder(id, technicianId);
      return { status: existing ? 'conflict' : 'not_found' };
    },

    async openReportPhoto(id: string, technicianId: string) {
      const key = await repository.getAssignedReportPhotoKey(id, technicianId);
      return key ? photos.get(key) : null;
    },
  };
}
