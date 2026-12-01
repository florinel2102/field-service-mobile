import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test, type TestContext } from 'node:test';
import { MongoDBContainer, type StartedMongoDBContainer } from '@testcontainers/mongodb';
import { type Db, MongoClient, ObjectId } from 'mongodb';
import sharp from 'sharp';
import { buildApp } from '../../src/app.ts';
import { demoManagers, demoTechnicians, seedDemoData } from '../../src/infrastructure/mongo/seed-demo.ts';
import { createFileReportPhotoStorage } from '../../src/infrastructure/photos/file-storage.ts';
import { createR2ReportPhotoStorage } from '../../src/infrastructure/photos/r2-storage.ts';
import { createUserRepository, getUsersCollection } from '../../src/modules/auth/mongo-repository.ts';
import { verifyPassword } from '../../src/modules/auth/passwords.ts';
import { createSignIn } from '../../src/modules/auth/sign-in.ts';
import type { AvailableRequest, CompanyTechnician, CompanyWork, CompanyWorkDetail } from '../../src/modules/dispatch/model.ts';
import { createDispatchRepository } from '../../src/modules/dispatch/mongo-repository.ts';
import { createDispatchService } from '../../src/modules/dispatch/service.ts';
import type { WorkOrderDetail, WorkOrderSummary } from '../../src/modules/work-orders/model.ts';
import { createWorkOrderRepository, getWorkOrdersCollection } from '../../src/modules/work-orders/mongo-repository.ts';
import type { ReportPhotoStorage } from '../../src/modules/work-orders/report.ts';
import { createWorkOrderService } from '../../src/modules/work-orders/service.ts';

let container: StartedMongoDBContainer | undefined;
let mongo: MongoClient | undefined;
let app: ReturnType<typeof buildApp>;
let db: Db;
let repository: ReturnType<typeof createWorkOrderRepository>;
let photoDirectory: string;
let photoStorage: ReportPhotoStorage;
let jpeg: Buffer;
const jwtSecret = randomBytes(32).toString('hex');

before(async () => {
  container = await new MongoDBContainer('mongo:8.0').start();
  mongo = new MongoClient(container.getConnectionString(), { directConnection: true });
  db = mongo.db('field_service_integration');
  await seedDemoData(db);
  await seedDemoData(db);

  repository = createWorkOrderRepository(mongo, db);
  photoDirectory = await mkdtemp(join(tmpdir(), 'field-service-photos-'));
  photoStorage = createFileReportPhotoStorage(photoDirectory);
  jpeg = await sharp({ create: { width: 4, height: 3, channels: 3, background: 'steelblue' } }).jpeg().toBuffer();
  app = reportApp(photoStorage);
  await app.ready();
});

after(async () => {
  try {
    await app?.close();
    await mongo?.close();
  } finally {
    await Promise.all([
      container?.stop(),
      photoDirectory && rm(photoDirectory, { recursive: true, force: true }),
    ]);
  }
});

function reportApp(photos: ReportPhotoStorage, writeReport = repository.tryCompleteAssignedWorkOrder) {
  assert.ok(mongo);
  const { findUserByEmail, findUserById } = createUserRepository(mongo, db);
  const dispatch = createDispatchService(createDispatchRepository(mongo, db));
  const workOrders = createWorkOrderService({ ...repository, tryCompleteAssignedWorkOrder: writeReport }, photos);
  return buildApp(
    { jwtSecret, logger: false },
    {
      auth: { signIn: createSignIn(findUserByEmail, verifyPassword), findUserById },
      dispatch,
      workOrders,
      checkDatabase: async () => { await db.command({ ping: 1 }); },
    },
  );
}

function login(email: string, password: string) {
  return app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email, password } });
}

function list(accessToken?: string) {
  return app.inject({
    method: 'GET', url: '/api/v1/work-orders',
    headers: accessToken ? { authorization: `Bearer ${accessToken}` } : undefined,
  });
}

async function signInAs({ email, password }: { email: string; password: string }) {
  const response = await login(email, password);
  assert.equal(response.statusCode, 200, response.body);
  return response.json<{ accessToken: string }>().accessToken;
}

function dispatch(path: string, token?: string, method: 'GET' | 'POST' = 'GET', payload?: object) {
  return app.inject({
    method, url: `/api/v1/dispatch${path}`, payload,
    headers: token ? { authorization: `Bearer ${token}` } : undefined,
  });
}

function assign(id: string, technicianId: string, token: string) {
  return dispatch(`/${id}/assign`, token, 'POST', { technicianId });
}

function detail(id: string, accessToken?: string) {
  return app.inject({
    method: 'GET', url: `/api/v1/work-orders/${id}`,
    headers: accessToken ? { authorization: `Bearer ${accessToken}` } : undefined,
  });
}

function start(id: string, accessToken?: string) {
  return app.inject({
    method: 'POST', url: `/api/v1/work-orders/${id}/start`,
    headers: accessToken ? { authorization: `Bearer ${accessToken}` } : undefined,
  });
}

async function givenReportOrder(t: TestContext) {
  const workOrders = getWorkOrdersCollection(db);
  const { insertedId } = await workOrders.insertOne({
    technicianId: new ObjectId(demoTechnicians.alex.id),
    title: 'Report test work order',
    address: 'Demo address',
    description: 'Repair the leak',
    status: 'assigned',
    scheduledStartAt: new Date('2026-11-25T09:00:00Z'),
    scheduledEndAt: new Date('2026-11-25T10:00:00Z'),
    startedAt: null,
    history: [{ status: 'assigned', at: new Date('2026-11-24T12:00:00Z'), actorId: null }],
    report: null,
  });
  t.after(async () => { await workOrders.deleteOne({ _id: insertedId }); });
  return insertedId.toHexString();
}

function reportForm(note = 'Replaced the seal.', photo = jpeg, type = 'image/jpeg') {
  const form = new FormData();
  form.set('note', note);
  form.set('photo', new Blob([Uint8Array.from(photo)], { type }), 'report.jpg');
  return form;
}

async function complete(id: string, token?: string, form = reportForm(), api = app) {
  const url = `/api/v1/work-orders/${id}/complete`;
  const request = new Request(`http://localhost${url}`, { method: 'POST', body: form });
  return api.inject({
    method: 'POST', url,
    payload: Buffer.from(await request.arrayBuffer()),
    headers: {
      'content-type': request.headers.get('content-type')!,
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
  });
}

function getPhoto(id: string, token?: string, api = app) {
  return api.inject({
    method: 'GET', url: `/api/v1/work-orders/${id}/report/photo`,
    headers: token ? { authorization: `Bearer ${token}` } : undefined,
  });
}

test('sign-in checks the password and returns only the public session fields', async () => {
  const { email, password, id, displayName, role, companyId } = demoTechnicians.alex;
  const response = await login(` ${email.toUpperCase()} `, password);
  assert.equal(response.statusCode, 200, response.body);
  const { accessToken, ...session } = response.json();
  const payload = app.jwt.verify<{ sub: string; exp: number; iat: number }>(accessToken);
  assert.equal(payload.sub, id);
  assert.equal(payload.exp - payload.iat, 3600);
  assert.deepEqual(session, {
    expiresIn: 3600, user: { id, displayName, role, companyId }, technician: { id, displayName },
  });

  const wrongPassword = await login(email, 'wrong-password');
  const unknownUser = await login('unknown@field-service.test', password);
  assert.equal(wrongPassword.statusCode, 401);
  assert.equal(unknownUser.statusCode, 401);
  assert.deepEqual(wrongPassword.json(), unknownUser.json());
});

test('manager sessions expose the role and company, and the API enforces the current account role', async (t) => {
  const { id, displayName, role, companyId, email, password } = demoManagers.jamie;
  const response = await login(email, password);
  assert.equal(response.statusCode, 200, response.body);
  const { accessToken, ...session } = response.json();
  assert.deepEqual(session, { expiresIn: 3600, user: { id, displayName, role, companyId } });

  const technicianToken = await signInAs(demoTechnicians.alex);
  const requestId = '200000000000000000000011';
  for (const [path, method] of [
    ['/inbox', 'GET'], ['/company', 'GET'], [`/company/${requestId}`, 'GET'], [`/${requestId}/claim`, 'POST'],
  ] as const) {
    const unsigned = await dispatch(path, undefined, method);
    assert.equal(unsigned.statusCode, 401, unsigned.body);
    assert.equal(unsigned.headers['www-authenticate'], 'Bearer');
    assert.equal((await dispatch(path, technicianToken, method)).statusCode, 403);
  }
  assert.equal((await list(accessToken)).statusCode, 403);
  assert.equal((await dispatch('/inbox', accessToken)).statusCode, 200);

  const users = getUsersCollection(db);
  const manager = { _id: new ObjectId(id) };
  await users.updateOne(manager, { $set: { companyId: null } });
  t.after(async () => { await users.updateOne(manager, { $set: { companyId: new ObjectId(companyId) } }); });
  assert.equal((await dispatch('/inbox', accessToken)).statusCode, 403);
});

test('managers see the same ordered summaries before a claim and only their own company work', async () => {
  const jamie = await signInAs(demoManagers.jamie);
  const casey = await signInAs(demoManagers.casey);
  const [northInbox, southInbox] = await Promise.all([
    dispatch('/inbox', jamie), dispatch('/inbox', casey),
  ]);
  assert.equal(northInbox.statusCode, 200, northInbox.body);
  assert.equal(southInbox.statusCode, 200, southInbox.body);
  assert.deepEqual(northInbox.json(), southInbox.json());
  const { requests } = northInbox.json<{ requests: AvailableRequest[] }>();
  assert.deepEqual(requests.map(({ title }) => title), ['Outdoor tap leaking', 'Slow kitchen drain', 'Radiator cold upstairs']);
  assert.deepEqual(requests.map(({ receivedAt }) => receivedAt), requests.map(({ receivedAt }) => receivedAt).sort());
  for (const request of requests) {
    assert.deepEqual(Object.keys(request).sort(), ['id', 'receivedAt', 'scheduledEndAt', 'scheduledStartAt', 'title']);
  }

  assert.equal((await dispatch(`/company/${requests[0].id}`, jamie)).statusCode, 404);
  assert.equal((await dispatch('/company/200000000000000000000003', jamie)).statusCode, 404);
  assert.equal((await dispatch('/company/invalid-id', jamie)).statusCode, 400);
  assert.equal((await dispatch('/invalid-id/claim', jamie, 'POST')).statusCode, 400);
  assert.equal((await dispatch('/200000000000000000000009/claim', jamie, 'POST')).statusCode, 404);
  assert.equal((await dispatch('/200000000000000000000003/claim', jamie, 'POST')).statusCode, 404);
  const north = await dispatch('/company', jamie);
  assert.equal(north.statusCode, 200, north.body);
  const { companyName, workOrders } = north.json<CompanyWork>();
  assert.equal(companyName, 'Northline Service');
  assert.deepEqual(workOrders.map(({ title }) => title), ['Leak under the sink', 'Dripping tap']);
});

test('simultaneous claims have one winner and the claimed request remains private to that company', async () => {
  const id = '200000000000000000000011';
  const managers = [demoManagers.jamie, demoManagers.casey] as const;
  const tokens = await Promise.all(managers.map(signInAs));
  const responses = await Promise.all(tokens.map((token) => dispatch(`/${id}/claim`, token, 'POST')));
  assert.deepEqual(responses.map(({ statusCode }) => statusCode).sort(), [200, 409]);
  const winnerIndex = responses.findIndex(({ statusCode }) => statusCode === 200);
  const winningManager = managers[winnerIndex];
  const winner = tokens[winnerIndex];
  const loser = tokens[1 - winnerIndex];
  assert.deepEqual(responses[1 - winnerIndex].json(), { message: 'Request is no longer available' });

  const claimed = responses[winnerIndex].json<CompanyWorkDetail>();
  assert.equal(claimed.id, id);
  assert.equal(claimed.status, 'claimed');
  assert.equal(claimed.address, '18 Birch Road, Demo City');
  const stored = await getWorkOrdersCollection(db).findOne({ _id: new ObjectId(id) });
  assert.ok(stored);
  assert.equal(stored.status, 'claimed');
  assert.equal(stored.companyId?.toHexString(), winningManager.companyId);
  assert.equal(stored.claimedBy?.toHexString(), winningManager.id);
  assert.equal(stored.claimedAt?.toISOString(), claimed.claimedAt);
  assert.equal(stored.technicianId, null);
  assert.deepEqual(stored.history, []);

  await seedDemoData(db);
  const kept = await getWorkOrdersCollection(db).findOne({ _id: new ObjectId(id) });
  assert.deepEqual(kept, stored);
  for (const token of tokens) {
    const response = await dispatch('/inbox', token);
    assert.equal(response.statusCode, 200, response.body);
    assert.ok(response.json<{ requests: AvailableRequest[] }>().requests.every((request) => request.id !== id));
  }
  const ownDetail = await dispatch(`/company/${id}`, winner);
  assert.equal(ownDetail.statusCode, 200, ownDetail.body);
  assert.deepEqual(ownDetail.json(), claimed);
  assert.equal((await dispatch(`/company/${id}`, loser)).statusCode, 404);
  assert.equal((await dispatch(`/${id}/claim`, winner, 'POST')).statusCode, 409);

  const ownWork = await dispatch('/company', winner);
  assert.equal(ownWork.statusCode, 200, ownWork.body);
  assert.ok(ownWork.json<CompanyWork>().workOrders.some((order) => order.id === id && order.status === 'claimed'));
  const foreignWork = await dispatch('/company', loser);
  assert.equal(foreignWork.statusCode, 200, foreignWork.body);
  assert.ok(foreignWork.json<CompanyWork>().workOrders.every((order) => order.id !== id));
  for (const technician of Object.values(demoTechnicians)) {
    const token = await signInAs(technician);
    assert.equal((await detail(id, token)).statusCode, 404);
    const response = await list(token);
    assert.equal(response.statusCode, 200, response.body);
    assert.ok(response.json<{ workOrders: WorkOrderSummary[] }>().workOrders.every((order) => order.id !== id));
  }
});

test('assigned list rejects missing, invalid and expired sessions', async () => {
  const expired = app.jwt.sign({ sub: demoTechnicians.alex.id }, { expiresIn: '1s', clockTimestamp: 1_000 });
  for (const token of [undefined, 'invalid-token', expired]) {
    const response = await list(token);
    assert.equal(response.statusCode, 401, response.body);
    assert.equal(response.headers['www-authenticate'], 'Bearer');
  }
});

test('each technician gets only their own work orders in schedule order', async () => {
  const expectedTitles = {
    alex: ['Leak under the sink', 'Dripping tap'],
    mara: ['Low shower pressure'],
  };
  for (const key of ['alex', 'mara'] as const) {
    const response = await list(await signInAs(demoTechnicians[key]));
    assert.equal(response.statusCode, 200, response.body);
    const { workOrders } = response.json<{ workOrders: WorkOrderSummary[] }>();
    assert.deepEqual(workOrders.map((order) => order.title), expectedTitles[key]);
    for (const order of workOrders) {
      assert.deepEqual(Object.keys(order).sort(), ['id', 'scheduledEndAt', 'scheduledStartAt', 'status', 'title']);
      assert.equal(order.status, 'assigned');
      assert.ok(Date.parse(order.scheduledEndAt) > Date.parse(order.scheduledStartAt));
    }
  }
});

test('reseeding adds company scope and translates original demo copy while preserving progress and edits', async () => {
  assert.ok(mongo);
  const migrationDb = mongo.db('field_service_seed_upgrade');
  await seedDemoData(migrationDb);
  const workOrders = getWorkOrdersCollection(migrationDb);
  const users = getUsersCollection(migrationDb);
  const alex = { _id: new ObjectId(demoTechnicians.alex.id) };
  await users.updateOne(alex, { $unset: { role: '', companyId: '' } });
  const { findUserById } = createUserRepository(mongo, migrationDb);
  assert.deepEqual(await findUserById(demoTechnicians.alex.id), {
    id: demoTechnicians.alex.id, displayName: demoTechnicians.alex.displayName, role: 'technician', companyId: null,
  });
  const original = { _id: new ObjectId('200000000000000000000001') };
  const edited = { _id: new ObjectId('200000000000000000000002') };
  const report = { note: 'Replaced seal.', photoKey: 'test-photo.jpg', completedAt: new Date() };
  const history = [{ status: 'completed' as const, at: report.completedAt, actorId: null }];
  await workOrders.updateOne(original, {
    $unset: { companyId: '' },
    $set: {
      title: 'Scurgere sub chiuvetă',
      address: 'Strada Lalelelor 12, Orașul Demo',
      description: 'Verifică etanșarea sifonului și a racordurilor de sub chiuvetă.',
      status: 'completed', report, history,
    },
  });
  await workOrders.updateOne(edited, { $set: { title: 'Custom title' } });

  await seedDemoData(migrationDb);
  const translated = await workOrders.findOne(original);
  assert.ok(translated);
  assert.equal(translated.title, 'Leak under the sink');
  assert.equal(translated.address, '12 Tulip Street, Demo City');
  assert.equal(translated.description, 'Check the seal on the trap and the connections beneath the sink.');
  assert.equal(translated.status, 'completed');
  assert.equal(translated.companyId?.toHexString(), demoTechnicians.alex.companyId);
  assert.deepEqual(translated.report, report);
  assert.deepEqual(translated.history, history);
  assert.equal((await workOrders.findOne(edited))?.title, 'Custom title');
  const account = await users.findOne(alex);
  assert.equal(account?.role, 'technician');
  assert.equal(account?.companyId?.toHexString(), demoTechnicians.alex.companyId);
});

test('the manager roster exposes only technician identities from that company', async () => {
  for (const [manager, team] of [
    [demoManagers.jamie, [demoTechnicians.alex, demoTechnicians.sam]],
    [demoManagers.casey, [demoTechnicians.mara]],
  ] as const) {
    const response = await dispatch('/technicians', await signInAs(manager));
    assert.equal(response.statusCode, 200, response.body);
    assert.deepEqual(response.json<{ technicians: CompanyTechnician[] }>(), {
      technicians: team.map(({ id, displayName }) => ({ id, displayName })),
    });
  }

  const alex = await signInAs(demoTechnicians.alex);
  assert.equal((await dispatch('/technicians')).statusCode, 401);
  assert.equal((await dispatch('/technicians', alex)).statusCode, 403);
  assert.equal((await assign('200000000000000000000012', demoTechnicians.alex.id, alex)).statusCode, 403);
});

test('assignment requires a claimed company order and a technician on the same team', async () => {
  const id = '200000000000000000000012';
  const jamie = await signInAs(demoManagers.jamie);
  const casey = await signInAs(demoManagers.casey);
  const { alex, mara } = demoTechnicians;

  assert.equal((await assign(id, alex.id, jamie)).statusCode, 404);
  assert.equal((await assign('invalid-id', alex.id, jamie)).statusCode, 400);
  assert.equal((await dispatch(`/${id}/assign`, jamie, 'POST', {})).statusCode, 400);
  assert.equal((await assign(id, 'invalid-technician', jamie)).statusCode, 400);
  assert.equal((await dispatch(`/${id}/claim`, jamie, 'POST')).statusCode, 200);

  const foreignOrder = await assign(id, mara.id, casey);
  assert.equal(foreignOrder.statusCode, 404);
  assert.deepEqual(foreignOrder.json(), { message: 'Work order not found' });
  for (const invalidTechnician of [mara.id, demoManagers.jamie.id, '100000000000000000000009']) {
    const rejected = await assign(id, invalidTechnician, jamie);
    assert.equal(rejected.statusCode, 404, rejected.body);
    assert.deepEqual(rejected.json(), { message: 'Technician not found' });
  }
  assert.equal((await assign('200000000000000000000001', alex.id, jamie)).statusCode, 409);

  const order = await getWorkOrdersCollection(db).findOne({ _id: new ObjectId(id) });
  assert.equal(order?.status, 'claimed');
  assert.equal(order?.technicianId, null);
  assert.deepEqual(order?.history, []);
});

test('competing assignments add one history event and the selected technician can complete the work', async () => {
  const id = '200000000000000000000013';
  const manager = await signInAs(demoManagers.jamie);
  const claimed = await dispatch(`/${id}/claim`, manager, 'POST');
  assert.equal(claimed.statusCode, 200, claimed.body);
  const possibilities = [demoTechnicians.alex, demoTechnicians.sam];
  const responses = await Promise.all(possibilities.map((technician) => assign(id, technician.id, manager)));
  assert.deepEqual(responses.map(({ statusCode }) => statusCode).sort(), [200, 409]);

  const winnerIndex = responses.findIndex(({ statusCode }) => statusCode === 200);
  const technician = possibilities[winnerIndex];
  const assigned = responses[winnerIndex].json<CompanyWorkDetail>();
  assert.equal(assigned.id, id);
  assert.equal(assigned.status, 'assigned');
  assert.equal(assigned.claimedAt, claimed.json<CompanyWorkDetail>().claimedAt);
  assert.deepEqual(assigned.technician, { id: technician.id, displayName: technician.displayName });

  const workOrders = getWorkOrdersCollection(db);
  const filter = { _id: new ObjectId(id) };
  const stored = await workOrders.findOne(filter);
  assert.ok(stored);
  assert.equal(stored.technicianId?.toHexString(), technician.id);
  assert.equal(stored.companyId?.toHexString(), demoManagers.jamie.companyId);
  assert.equal(stored.history.length, 1);
  assert.equal(stored.history[0].status, 'assigned');
  assert.equal(stored.history[0].actorId?.toHexString(), demoManagers.jamie.id);
  assert.ok(stored.claimedAt);
  assert.ok(stored.history[0].at >= stored.claimedAt);
  await seedDemoData(db);
  assert.deepEqual(await workOrders.findOne(filter), stored);

  const technicianToken = await signInAs(technician);
  const technicianList = await list(technicianToken);
  assert.equal(technicianList.statusCode, 200, technicianList.body);
  assert.ok(technicianList.json<{ workOrders: WorkOrderSummary[] }>().workOrders.some((order) => order.id === id));
  assert.equal((await detail(id, await signInAs(possibilities[1 - winnerIndex]))).statusCode, 404);

  const started = await start(id, technicianToken);
  assert.equal(started.statusCode, 200, started.body);
  assert.equal(started.json<WorkOrderDetail>().status, 'in_progress');
  const inProgress = await dispatch('/company', manager);
  assert.equal(inProgress.statusCode, 200, inProgress.body);
  assert.ok(inProgress.json<CompanyWork>().workOrders.some((order) => order.id === id && order.status === 'in_progress'));

  const completed = await complete(id, technicianToken);
  assert.equal(completed.statusCode, 200, completed.body);
  const reopened = await detail(id, technicianToken);
  assert.equal(reopened.statusCode, 200, reopened.body);
  const order = reopened.json<WorkOrderDetail>();
  assert.equal(order.status, 'completed');
  assert.equal(order.report?.note, 'Replaced the seal.');
  assert.deepEqual(order.history.map(({ status }) => status), ['assigned', 'in_progress', 'completed']);
  const photo = await getPhoto(id, technicianToken);
  assert.equal(photo.statusCode, 200);
  assert.deepEqual(photo.rawPayload, jpeg);

  const companyWork = await dispatch('/company', manager);
  assert.equal(companyWork.statusCode, 200, companyWork.body);
  assert.ok(companyWork.json<CompanyWork>().workOrders.some((item) => item.id === id && item.status === 'completed'));
  const companyDetail = await dispatch(`/company/${id}`, manager);
  assert.equal(companyDetail.statusCode, 200, companyDetail.body);
  assert.deepEqual(companyDetail.json<CompanyWorkDetail>().technician, assigned.technician);
});

test('details and start validate the ID and require ownership of the order', async () => {
  const orderId = '200000000000000000000003';
  const missingId = '200000000000000000000009';
  const alexToken = await signInAs(demoTechnicians.alex);
  const maraToken = await signInAs(demoTechnicians.mara);

  for (const request of [detail, start]) {
    assert.equal((await request(orderId)).statusCode, 401);
    assert.equal((await request('invalid-id', alexToken)).statusCode, 400);
    const foreign = await request(orderId, alexToken);
    const missing = await request(missingId, alexToken);
    assert.equal(foreign.statusCode, 404, foreign.body);
    assert.equal(missing.statusCode, 404, missing.body);
    assert.deepEqual(foreign.json(), missing.json());
  }

  const response = await detail(orderId, maraToken);
  assert.equal(response.statusCode, 200, response.body);
  const order = response.json<WorkOrderDetail>();
  assert.equal(order.address, '7 Acacia Street, Demo City');
  assert.equal(order.description, 'Check the shower flow and inspect the filter.');
  assert.ok(Date.parse(order.scheduledEndAt) > Date.parse(order.scheduledStartAt));
  assert.equal(order.status, 'assigned');
  assert.equal(order.startedAt, null);
  assert.deepEqual(order.history.map(({ status, actorId }) => ({ status, actorId })), [
    { status: 'assigned', actorId: null },
  ]);
});

test('competing starts produce one transition and keep its timestamp and history on retry', async () => {
  const orderId = '200000000000000000000001';
  const token = await signInAs(demoTechnicians.alex);
  const before = Date.now();
  const attempts = await Promise.all([start(orderId, token), start(orderId, token)]);
  assert.deepEqual(attempts.map((response) => response.statusCode).sort(), [200, 409]);
  const success = attempts.find((response) => response.statusCode === 200)!;
  const order = success.json<WorkOrderDetail>();
  assert.equal(order.status, 'in_progress');
  assert.ok(order.startedAt);
  const startedAt = Date.parse(order.startedAt);
  assert.ok(startedAt >= before && startedAt <= Date.now());
  assert.deepEqual(order.history.map((entry) => entry.status), ['assigned', 'in_progress']);
  assert.deepEqual(order.history[1], {
    status: 'in_progress', at: order.startedAt, actorId: demoTechnicians.alex.id,
  });

  assert.equal((await start(orderId, token)).statusCode, 409);
  const read = await detail(orderId, token);
  assert.equal(read.statusCode, 200, read.body);
  assert.deepEqual(read.json(), order);
  const response = await list(token);
  const { workOrders } = response.json<{ workOrders: WorkOrderSummary[] }>();
  assert.equal(workOrders.find(({ id }) => id === orderId)?.status, 'in_progress');
});

test('report completion validates parts, a decodable JPEG, size, ownership and current status', async (t) => {
  const id = await givenReportOrder(t);
  const alexToken = await signInAs(demoTechnicians.alex);
  const maraToken = await signInAs(demoTechnicians.mara);
  const filesBefore = await readdir(photoDirectory);
  assert.equal((await complete(id)).statusCode, 401);
  assert.equal((await complete(id, maraToken)).statusCode, 404);
  assert.equal((await complete(id, alexToken)).statusCode, 409);
  assert.equal((await getPhoto(id, alexToken)).statusCode, 404);
  assert.equal((await start(id, alexToken)).statusCode, 200);

  const missingPhoto = reportForm();
  missingPhoto.delete('photo');
  const extraNote = reportForm();
  extraNote.append('note', 'Extra note');
  const extraPhoto = reportForm();
  extraPhoto.append('photo', new Blob([Uint8Array.from(jpeg)], { type: 'image/jpeg' }), 'extra.jpg');
  const corruptedJpeg = Buffer.concat([jpeg.subarray(0, 100), Buffer.from([0xff, 0xd9])]);
  const cases = [
    [missingPhoto, 400], [reportForm('  '), 400], [reportForm('a'.repeat(1_001)), 400],
    [extraNote, 400], [extraPhoto, 400], [reportForm('Note', jpeg, 'image/png'), 415],
    [reportForm('Note', corruptedJpeg), 415], [reportForm('Note', Buffer.alloc(5 * 1024 * 1024 + 1)), 413],
  ] as const;
  for (const [form, status] of cases) {
    const response = await complete(id, alexToken, form);
    assert.equal(response.statusCode, status, response.body);
  }

  const order = (await detail(id, alexToken)).json<WorkOrderDetail>();
  assert.equal(order.status, 'in_progress');
  assert.equal(order.report, null);
  assert.equal(order.history.length, 2);
  assert.deepEqual(await readdir(photoDirectory), filesBefore);
});

test('competing completions save one report, keep the winning photo and remove the unused upload', async (t) => {
  const id = await givenReportOrder(t);
  const alexToken = await signInAs(demoTechnicians.alex);
  const maraToken = await signInAs(demoTechnicians.mara);
  assert.equal((await start(id, alexToken)).statusCode, 200);
  const filesBefore = new Set(await readdir(photoDirectory));

  const uploads = Promise.withResolvers<void>();
  let uploaded = 0;
  const deadline = setTimeout(() => uploads.reject(new Error('Both uploads must reach storage')), 5_000);
  t.after(() => clearTimeout(deadline));
  const competingApp = reportApp({
    ...photoStorage,
    async put(key, photo) {
      await photoStorage.put(key, photo);
      if (++uploaded === 2) uploads.resolve();
      await uploads.promise;
    },
  });
  t.after(() => competingApp.close());

  const attempts = await Promise.all([
    complete(id, alexToken, reportForm('  First report  '), competingApp),
    complete(id, alexToken, reportForm('Second report'), competingApp),
  ]);
  assert.deepEqual(attempts.map(({ statusCode }) => statusCode).sort(), [200, 409]);
  assert.equal(uploaded, 2);
  const winner = attempts.find(({ statusCode }) => statusCode === 200);
  assert.ok(winner);
  const order = winner.json<WorkOrderDetail & { report: { photoPath: string } }>();
  assert.equal(order.status, 'completed');
  assert.equal(order.report.note, winner === attempts[0] ? 'First report' : 'Second report');
  assert.deepEqual(Object.keys(order.report).sort(), ['completedAt', 'note', 'photoPath']);
  assert.equal(order.report.photoPath, `/api/v1/work-orders/${id}/report/photo`);
  assert.deepEqual(order.history.map(({ status }) => status), ['assigned', 'in_progress', 'completed']);
  assert.deepEqual(order.history[2], {
    status: 'completed', at: order.report.completedAt, actorId: demoTechnicians.alex.id,
  });
  assert.deepEqual((await detail(id, alexToken)).json(), order);
  assert.equal((await complete(id, alexToken)).statusCode, 409);
  assert.equal((await getPhoto(id)).statusCode, 401);
  assert.equal((await getPhoto(id, maraToken)).statusCode, 404);
  const photo = await getPhoto(id, alexToken);
  assert.equal(photo.statusCode, 200, photo.body);
  assert.equal(photo.headers['content-type'], 'image/jpeg');
  assert.equal(photo.headers['cache-control'], 'private, no-store');
  assert.deepEqual(photo.rawPayload, jpeg);
  assert.equal((await readdir(photoDirectory)).filter((name) => !filesBefore.has(name)).length, 1);
});

test('a failed photo upload leaves the work order in progress so the report can be retried', async (t) => {
  const id = await givenReportOrder(t);
  const token = await signInAs(demoTechnicians.alex);
  assert.equal((await start(id, token)).statusCode, 200);
  const before = (await detail(id, token)).json();
  const failingApp = reportApp({ ...photoStorage, async put() { throw new Error('Storage is down'); } });
  t.after(() => failingApp.close());

  assert.equal((await complete(id, token, reportForm(), failingApp)).statusCode, 503);
  assert.deepEqual((await detail(id, token)).json(), before);
  assert.equal((await getPhoto(id, token)).statusCode, 404);
  assert.equal((await complete(id, token)).statusCode, 200);
});

test('only the technician assigned to a completed order can obtain its R2 download URL', async (t) => {
  const id = await givenReportOrder(t);
  const alex = await signInAs(demoTechnicians.alex);
  const r2Api = reportApp(createR2ReportPhotoStorage({
    endpoint: 'https://account.r2.cloudflarestorage.com', bucket: 'private-demo',
    accessKeyId: 'local-test-access-key', secretAccessKey: 'local-test-secret',
  }));
  t.after(() => r2Api.close());

  const unfinished = await getPhoto(id, alex, r2Api);
  assert.equal(unfinished.statusCode, 404);
  assert.equal(unfinished.headers.location, undefined);
  assert.equal((await start(id, alex)).statusCode, 200);
  assert.equal((await complete(id, alex)).statusCode, 200);

  const sam = await signInAs(demoTechnicians.sam);
  const jamie = await signInAs(demoManagers.jamie);
  for (const [token, status] of [[undefined, 401], [sam, 404], [jamie, 403]] as const) {
    const rejected = await getPhoto(id, token, r2Api);
    assert.equal(rejected.statusCode, status);
    assert.equal(rejected.headers.location, undefined);
  }

  const result = await getPhoto(id, alex, r2Api);
  assert.equal(result.statusCode, 302);
  assert.equal(result.headers['cache-control'], 'private, no-store');
  assert.equal(result.rawPayload.length, 0);
  assert.ok(result.headers.location);
  const location = new URL(result.headers.location);
  const key = await repository.getAssignedReportPhotoKey(id, demoTechnicians.alex.id);
  assert.ok(key);
  assert.equal(location.origin, 'https://account.r2.cloudflarestorage.com');
  assert.equal(location.pathname, `/private-demo/${key}`);
  assert.equal(location.searchParams.get('X-Amz-Expires'), '300');
});

test('a lost database acknowledgement preserves the photo referenced by the committed report', async (t) => {
  const id = await givenReportOrder(t);
  const token = await signInAs(demoTechnicians.alex);
  assert.equal((await start(id, token)).statusCode, 200);
  const ambiguousApp = reportApp(photoStorage, async (...args) => {
    assert.ok(await repository.tryCompleteAssignedWorkOrder(...args));
    throw new Error('Database acknowledgement lost');
  });
  t.after(() => ambiguousApp.close());

  assert.equal((await complete(id, token, reportForm(), ambiguousApp)).statusCode, 503);
  const order = (await detail(id, token)).json<WorkOrderDetail>();
  assert.equal(order.status, 'completed');
  assert.equal(order.report?.note, 'Replaced the seal.');
  assert.equal(order.history.length, 3);
  const photo = await getPhoto(id, token);
  assert.equal(photo.statusCode, 200, photo.body);
  assert.deepEqual(photo.rawPayload, jpeg);
});
