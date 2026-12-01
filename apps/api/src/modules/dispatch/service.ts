import type { CompanyWorkDetail, ManagerContext } from './model.ts';
import type { createDispatchRepository } from './mongo-repository.ts';

type ClaimResult =
  | { status: 'claimed'; request: CompanyWorkDetail }
  | { status: 'not_found' | 'conflict' };

type AssignResult =
  | { status: 'assigned'; order: CompanyWorkDetail }
  | { status: 'technician_not_found' | 'not_found' | 'conflict' };

export type DispatchService = ReturnType<typeof createDispatchService>;

export function createDispatchService(repository: ReturnType<typeof createDispatchRepository>) {
  return {
    listAvailableRequests: repository.listAvailableRequests,
    listCompanyWork: repository.listCompanyWork,
    getCompanyWork: repository.getCompanyWork,
    listCompanyTechnicians: repository.listCompanyTechnicians,

    async claim(id: string, manager: ManagerContext): Promise<ClaimResult> {
      const request = await repository.tryClaimRequest(id, manager, new Date());
      if (request) return { status: 'claimed', request };

      return { status: await repository.isIncomingRequest(id) ? 'conflict' : 'not_found' };
    },

    async assign(id: string, manager: ManagerContext, technicianId: string): Promise<AssignResult> {
      const technician = await repository.findCompanyTechnician(technicianId, manager.companyId);
      if (!technician) return { status: 'technician_not_found' };

      const order = await repository.tryAssignWorkOrder(id, manager, technician, new Date());
      if (order) return { status: 'assigned', order };

      return { status: await repository.getCompanyWork(id, manager.companyId) ? 'conflict' : 'not_found' };
    },
  };
}
