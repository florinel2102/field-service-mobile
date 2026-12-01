export type UserRole = 'technician' | 'manager';

export interface User {
  id: string;
  displayName: string;
  role: UserRole;
  companyId: string | null;
}

export type FindUserById = (id: string) => Promise<User | null>;
export type FindUserByEmail = (email: string) => Promise<(User & { passwordHash: string }) | null>;
export type SignIn = (email: string, password: string) => Promise<User | null>;

export function createSignIn(
  findUserByEmail: FindUserByEmail,
  verifyPassword: (password: string, passwordHash?: string) => Promise<boolean>,
): SignIn {
  return async (email, password) => {
    const user = await findUserByEmail(email.trim().toLowerCase());
    const validPassword = await verifyPassword(password, user?.passwordHash);
    if (!user || !validPassword) return null;

    const { id, displayName, role, companyId } = user;
    return { id, displayName, role, companyId };
  };
}
