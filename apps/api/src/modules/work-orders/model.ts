export const technicianStatuses = ['assigned', 'in_progress', 'completed'] as const;
export type WorkOrderStatus = typeof technicianStatuses[number];

export const startWorkOrderTransition = { from: 'assigned', to: 'in_progress' } as const;
export const completeWorkOrderTransition = { from: 'in_progress', to: 'completed' } as const;

export interface WorkOrderSummary {
  id: string;
  title: string;
  status: WorkOrderStatus;
  scheduledStartAt: string;
  scheduledEndAt: string;
}

export interface WorkOrderDetail extends WorkOrderSummary {
  address: string;
  description: string;
  startedAt: string | null;
  history: { status: WorkOrderStatus; at: string; actorId: string | null }[];
  report: { note: string; completedAt: string } | null;
}
