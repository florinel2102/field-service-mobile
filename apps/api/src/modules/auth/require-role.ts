import type { FastifyReply, FastifyRequest } from 'fastify';
import type { FindUserById, User, UserRole } from './sign-in.ts';

declare module 'fastify' {
  interface FastifyRequest {
    account: User | null;
  }
}

export const objectIdPattern = /^[0-9a-fA-F]{24}$/;

function authenticationRequired(reply: FastifyReply) {
  return reply.header('WWW-Authenticate', 'Bearer').code(401).send({ message: 'Authentication required' });
}

export function requireRole(role: UserRole, findUserById: FindUserById) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      await request.jwtVerify();
    } catch {
      return authenticationRequired(reply);
    }

    const { sub } = request.user;
    if (typeof sub !== 'string' || !objectIdPattern.test(sub)) return authenticationRequired(reply);

    const account = await findUserById(sub);
    if (!account) return authenticationRequired(reply);
    if (account.role !== role || (role === 'manager' && !account.companyId)) {
      return reply.code(403).send({ message: 'This account cannot access this resource' });
    }

    request.account = account;
  };
}
