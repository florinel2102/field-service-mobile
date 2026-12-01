import { ObjectId, type Db, type MongoClient, type WithId } from 'mongodb';
import {
  completeWorkOrderTransition,
  startWorkOrderTransition,
  technicianStatuses,
  type WorkOrderDetail,
  type WorkOrderStatus,
  type WorkOrderSummary,
} from './model.ts';
import type { StoredReport } from './report.ts';

interface WorkOrderFields {
  companyId?: ObjectId | null;
  title: string;
  address: string;
  description: string;
  scheduledStartAt: Date;
  scheduledEndAt: Date;
  receivedAt?: Date;
  claimedAt?: Date;
  claimedBy?: ObjectId;
  startedAt: Date | null;
  history: { status: WorkOrderStatus; at: Date; actorId: ObjectId | null }[];
  report: StoredReport | null;
}

type AssignedWorkOrderDocument = WorkOrderFields & { technicianId: ObjectId; status: WorkOrderStatus };

export type WorkOrderDocument = AssignedWorkOrderDocument | (WorkOrderFields & {
  technicianId: null;
  status: 'available' | 'claimed';
  receivedAt: Date;
});

type SummaryDocument = Pick<WithId<AssignedWorkOrderDocument>, '_id' | 'title' | 'status' | 'scheduledStartAt' | 'scheduledEndAt'>;

function toSummary(order: SummaryDocument): WorkOrderSummary {
  return {
    id: order._id.toHexString(),
    title: order.title,
    status: order.status,
    scheduledStartAt: order.scheduledStartAt.toISOString(),
    scheduledEndAt: order.scheduledEndAt.toISOString(),
  };
}

function toDetail(order: WithId<WorkOrderDocument> | null): WorkOrderDetail | null {
  if (!order?.technicianId) return null;

  return {
    ...toSummary(order),
    address: order.address,
    description: order.description,
    startedAt: order.startedAt?.toISOString() ?? null,
    history: order.history.map(({ status, at, actorId }) => ({
      status, at: at.toISOString(), actorId: actorId?.toHexString() ?? null,
    })),
    report: order.report && { note: order.report.note, completedAt: order.report.completedAt.toISOString() },
  };
}

export function getWorkOrdersCollection(db: Db) {
  return db.collection<WorkOrderDocument>('workOrders');
}

export function createWorkOrderRepository(client: MongoClient, db: Db = client.db()) {
  const workOrders = getWorkOrdersCollection(db);

  async function listAssignedWorkOrders(technicianId: string): Promise<WorkOrderSummary[]> {
    await client.connect();
    return workOrders
      .find({ technicianId: new ObjectId(technicianId), status: { $in: technicianStatuses } })
      .sort({ scheduledStartAt: 1, _id: 1 })
      .project<SummaryDocument>({
        title: 1, status: 1, scheduledStartAt: 1, scheduledEndAt: 1,
      })
      .map(toSummary)
      .toArray();
  }

  async function getAssignedWorkOrder(id: string, technicianId: string): Promise<WorkOrderDetail | null> {
    await client.connect();
    const order = await workOrders.findOne({
      _id: new ObjectId(id), technicianId: new ObjectId(technicianId), status: { $in: technicianStatuses },
    });
    return toDetail(order);
  }

  async function tryStartAssignedWorkOrder(
    id: string, technicianId: string, startedAt: Date,
  ): Promise<WorkOrderDetail | null> {
    await client.connect();
    const actorId = new ObjectId(technicianId);
    const { from, to } = startWorkOrderTransition;
    const order = await workOrders.findOneAndUpdate(
      { _id: new ObjectId(id), technicianId: actorId, status: from },
      {
        $set: { status: to, startedAt },
        $push: { history: { status: to, at: startedAt, actorId } },
      },
      { returnDocument: 'after' },
    );
    return toDetail(order);
  }

  async function tryCompleteAssignedWorkOrder(
    id: string, technicianId: string, report: StoredReport,
  ): Promise<WorkOrderDetail | null> {
    await client.connect();
    const actorId = new ObjectId(technicianId);
    const { from, to } = completeWorkOrderTransition;
    const order = await workOrders.findOneAndUpdate(
      { _id: new ObjectId(id), technicianId: actorId, status: from },
      {
        $set: { status: to, report },
        $push: { history: { status: to, at: report.completedAt, actorId } },
      },
      { returnDocument: 'after' },
    );
    return toDetail(order);
  }

  async function getAssignedReportPhotoKey(id: string, technicianId: string): Promise<string | null> {
    await client.connect();
    const order = await workOrders.findOne(
      { _id: new ObjectId(id), technicianId: new ObjectId(technicianId), status: completeWorkOrderTransition.to },
      { projection: { 'report.photoKey': 1 } },
    );
    return order?.report?.photoKey ?? null;
  }

  return {
    listAssignedWorkOrders, getAssignedWorkOrder, tryStartAssignedWorkOrder,
    tryCompleteAssignedWorkOrder, getAssignedReportPhotoKey,
  };
}
