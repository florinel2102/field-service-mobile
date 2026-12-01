import { createMongoClient } from './client.ts';
import { seedDemoData } from './seed-demo.ts';

const mongo = createMongoClient();

try {
  await mongo.connect();
  await seedDemoData(mongo.db());
  console.log('Demo companies, accounts, requests and work orders are ready.');
} finally {
  await mongo.close();
}
