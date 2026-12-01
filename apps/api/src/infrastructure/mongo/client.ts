import { MongoClient } from 'mongodb';

export function createMongoClient() {
  return new MongoClient(
    process.env.MONGODB_URI ?? 'mongodb://127.0.0.1:27017/field_service_mobile',
    { serverSelectionTimeoutMS: 2_000 },
  );
}
