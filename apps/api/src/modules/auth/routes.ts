import type { FastifyPluginAsync } from 'fastify';
import type { SignIn } from './sign-in.ts';

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: { sub: string };
    user: { sub: string };
  }
}

export interface AuthRoutesOptions {
  signIn: SignIn;
}

interface LoginBody {
  email: string;
  password: string;
}

const expiresIn = 60 * 60;

export const authRoutes: FastifyPluginAsync<AuthRoutesOptions> = async (app, { signIn }) => {
  app.post<{ Body: LoginBody }>('/login', {
    schema: {
      body: {
        type: 'object',
        required: ['email', 'password'],
        additionalProperties: false,
        properties: {
          email: { type: 'string', minLength: 1, maxLength: 254 },
          password: { type: 'string', minLength: 1, maxLength: 256 },
        },
      },
    },
  }, async ({ body }, reply) => {
    const user = await signIn(body.email, body.password);
    if (!user) return reply.code(401).send({ message: 'Invalid email or password' });

    const accessToken = app.jwt.sign({ sub: user.id }, { expiresIn: `${expiresIn}s` });
    const session = { accessToken, expiresIn, user };
    if (user.role === 'technician') {
      return { ...session, technician: { id: user.id, displayName: user.displayName } };
    }
    return session;
  });
};
