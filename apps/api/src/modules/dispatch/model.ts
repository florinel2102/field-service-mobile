import type { WorkOrderStatus } from '../work-orders/model.ts';

export const assignWorkOrderTransition = { from: 'claimed', to: 'assigned' } as const;

interface RequestSummary {
  id: string;
  title: string;
  scheduledStartAt: string;
  scheduledEndAt: string;
}

export interface AvailableRequest extends RequestSummary {
  receivedAt: string;
}

export interface CompanyWorkSummary extends RequestSummary {
  status: 'claimed' | WorkOrderStatus;
}

export interface CompanyWorkDetail extends CompanyWorkSummary {
  address: string;
  description: string;
  claimedAt: string | null;
  technician: CompanyTechnician | null;
}

export interface CompanyTechnician {
  id: string;
  displayName: string;
}

export interface CompanyWork {
  companyName: string | null;
  workOrders: CompanyWorkSummary[];
}

export interface ManagerContext {
  id: string;
  companyId: string;
}
