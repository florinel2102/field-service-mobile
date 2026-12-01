import { ObjectId, type Db, type MongoClient, type WithId } from 'mongodb';
import { getUsersCollection } from '../auth/mongo-repository.ts';
import { getWorkOrdersCollection, type WorkOrderDocument } from '../work-orders/mongo-repository.ts';
import {
  assignWorkOrderTransition,
  type AvailableRequest, type CompanyTechnician, type CompanyWork, type CompanyWorkDetail,
  type CompanyWorkSummary, type ManagerContext,
} from './model.ts';

interface CompanyDocument {
  name: string;
}

export function getCompaniesCollection(db: Db) {
  return db.collection<CompanyDocument>('companies');
}

type SummaryDocument = Pick<WithId<WorkOrderDocument>, '_id' | 'title' | 'scheduledStartAt' | 'scheduledEndAt'>;
type AvailableDocument = SummaryDocument & { receivedAt: Date };
type CompanySummaryDocument = SummaryDocument & { status: CompanyWorkSummary['status'] };
type CompanyDetailDocument = CompanySummaryDocument
  & Pick<WorkOrderDocument, 'address' | 'description' | 'claimedAt' | 'technicianId'>;
type TechnicianDocument = { _id: ObjectId; displayName: string };

const summaryFields = { title: 1, scheduledStartAt: 1, scheduledEndAt: 1 } as const;
const detailFields = { ...summaryFields, status: 1, address: 1, description: 1, claimedAt: 1, technicianId: 1 } as const;
const availableFilter = { status: 'available', companyId: null, technicianId: null, receivedAt: { $type: 'date' } } as const;

function toSummary(order: SummaryDocument) {
  return {
    id: order._id.toHexString(),
    title: order.title,
    scheduledStartAt: order.scheduledStartAt.toISOString(),
    scheduledEndAt: order.scheduledEndAt.toISOString(),
  };
}

function toCompanySummary(order: CompanySummaryDocument): CompanyWorkSummary {
  return { ...toSummary(order), status: order.status };
}

function toCompanyDetail(order: CompanyDetailDocument, technician: CompanyTechnician | null = null): CompanyWorkDetail {
  return {
    ...toCompanySummary(order),
    address: order.address,
    description: order.description,
    claimedAt: order.claimedAt?.toISOString() ?? null,
    technician,
  };
}

function toTechnician(user: TechnicianDocument): CompanyTechnician {
  return { id: user._id.toHexString(), displayName: user.displayName };
}

export function createDispatchRepository(client: MongoClient, db: Db = client.db()) {
  const workOrders = getWorkOrdersCollection(db);
  const companies = getCompaniesCollection(db);
  const users = getUsersCollection(db);

  async function listCompanyTechnicians(companyId: string): Promise<CompanyTechnician[]> {
    await client.connect();
    return users.find({ companyId: new ObjectId(companyId), role: 'technician' })
      .sort({ displayName: 1, _id: 1 })
      .project<TechnicianDocument>({ displayName: 1 })
      .map(toTechnician)
      .toArray();
  }

  async function findCompanyTechnician(id: string, companyId: string): Promise<CompanyTechnician | null> {
    await client.connect();
    const user = await users.findOne<TechnicianDocument>(
      { _id: new ObjectId(id), companyId: new ObjectId(companyId), role: 'technician' },
      { projection: { displayName: 1 } },
    );
    return user && toTechnician(user);
  }

  async function listAvailableRequests(): Promise<AvailableRequest[]> {
    await client.connect();
    return workOrders.find(availableFilter)
      .sort({ receivedAt: 1, _id: 1 })
      .project<AvailableDocument>({ ...summaryFields, receivedAt: 1 })
      .map((order) => ({ ...toSummary(order), receivedAt: order.receivedAt.toISOString() }))
      .toArray();
  }

  async function listCompanyWork(companyId: string): Promise<CompanyWork> {
    await client.connect();
    const companyKey = new ObjectId(companyId);
    const [company, orders] = await Promise.all([
      companies.findOne({ _id: companyKey }, { projection: { name: 1 } }),
      workOrders.find({ companyId: companyKey, status: { $ne: 'available' } })
        .sort({ scheduledStartAt: 1, _id: 1 })
        .project<CompanySummaryDocument>({ ...summaryFields, status: 1 })
        .map(toCompanySummary)
        .toArray(),
    ]);
    return { companyName: company?.name ?? null, workOrders: orders };
  }

  async function getCompanyWork(id: string, companyId: string): Promise<CompanyWorkDetail | null> {
    await client.connect();
    const order = await workOrders.findOne<CompanyDetailDocument>(
      { _id: new ObjectId(id), companyId: new ObjectId(companyId), status: { $ne: 'available' } },
      { projection: detailFields },
    );
    if (!order) return null;

    const technician = order.technicianId
      ? await findCompanyTechnician(order.technicianId.toHexString(), companyId)
      : null;
    return toCompanyDetail(order, technician);
  }

  async function tryClaimRequest(id: string, manager: ManagerContext, claimedAt: Date): Promise<CompanyWorkDetail | null> {
    await client.connect();
    const order = await workOrders.findOneAndUpdate(
      { _id: new ObjectId(id), ...availableFilter },
      { $set: { status: 'claimed', companyId: new ObjectId(manager.companyId), claimedBy: new ObjectId(manager.id), claimedAt } },
      { returnDocument: 'after', projection: detailFields },
    );

    return order && toCompanyDetail({ ...order, status: 'claimed' });
  }

  async function isIncomingRequest(id: string) {
    await client.connect();
    return Boolean(await workOrders.findOne(
      { _id: new ObjectId(id), receivedAt: { $type: 'date' } },
      { projection: { _id: 1 } },
    ));
  }

  async function tryAssignWorkOrder(
    id: string, manager: ManagerContext, technician: CompanyTechnician, assignedAt: Date,
  ): Promise<CompanyWorkDetail | null> {
    await client.connect();
    const { from, to } = assignWorkOrderTransition;
    const order = await workOrders.findOneAndUpdate(
      { _id: new ObjectId(id), companyId: new ObjectId(manager.companyId), status: from, technicianId: null },
      {
        $set: { status: to, technicianId: new ObjectId(technician.id) },
        $push: { history: { status: to, at: assignedAt, actorId: new ObjectId(manager.id) } },
      },
      { returnDocument: 'after', projection: detailFields },
    );
    return order && toCompanyDetail({ ...order, status: to }, technician);
  }

  return {
    listAvailableRequests, listCompanyWork, getCompanyWork, tryClaimRequest, isIncomingRequest,
    listCompanyTechnicians, findCompanyTechnician, tryAssignWorkOrder,
  };
}
