import "fastify";

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  role: "teacher" | "student";
}

export interface AuthenticatedSession {
  id: string;
  user_id: string;
  csrf: string;
  expires_at: string | Date;
  email: string;
  name: string;
  role: "teacher" | "student";
}

declare module "fastify" {
  interface FastifyRequest {
    user: AuthenticatedUser | null;
    session: AuthenticatedSession | null;
  }
}
