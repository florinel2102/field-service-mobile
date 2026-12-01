import { ObjectId, type Db, type MongoClient, type WithId } from 'mongodb';
import type { FindUserByEmail, FindUserById, User, UserRole } from './sign-in.ts';

interface UserDocument {
  email: string;
  displayName: string;
  passwordHash: string;
  role?: UserRole;
  companyId?: ObjectId | null;
}

export function getUsersCollection(db: Db) {
  return db.collection<UserDocument>('users');
}

function toUser(user: WithId<Omit<UserDocument, 'passwordHash'>>): User {
  return {
    id: user._id.toHexString(),
    displayName: user.displayName,
    role: user.role ?? 'technician',
    companyId: user.companyId?.toHexString() ?? null,
  };
}

export function createUserRepository(client: MongoClient, db: Db = client.db()) {
  const users = getUsersCollection(db);

  const findUserByEmail: FindUserByEmail = async (email) => {
    await client.connect();
    const user = await users.findOne({ email });
    return user && { ...toUser(user), passwordHash: user.passwordHash };
  };

  const findUserById: FindUserById = async (id) => {
    await client.connect();
    const user = await users.findOne(
      { _id: new ObjectId(id) },
      { projection: { displayName: 1, role: 1, companyId: 1 } },
    );
    return user && toUser(user);
  };

  return { findUserByEmail, findUserById };
}
