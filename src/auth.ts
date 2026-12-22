import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { compare } from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { authConfig } from "@/auth.config";

export const { handlers, signIn, signOut, auth } = NextAuth({
  ...authConfig,
  providers: [
    Credentials({
      credentials: {
        phone: { label: "Phone", type: "text" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials) {
        const startedAt = Date.now();
        // A constant floor on the response time: without it an unknown phone
        // answers faster than a real one and the timing itself leaks which
        // accounts exist.
        const settle = async () => {
          const elapsed = Date.now() - startedAt;
          if (elapsed < 450) await new Promise((r) => setTimeout(r, 450 - elapsed));
        };
        const phone = typeof credentials?.phone === "string" ? credentials.phone.trim() : "";
        const password = typeof credentials?.password === "string" ? credentials.password : "";
        if (!phone || !password) {
          await settle();
          return null;
        }

        // Progressive throttling, counted from the audit log so it survives a
        // serverless cold start and needs no extra table.
        const since = new Date(Date.now() - 15 * 60 * 1000);
        const recentFailures = await prisma.auditLog.count({
          where: { entity: "LOGIN", entityId: phone, action: "LOGIN_FAILED", createdAt: { gte: since } },
        });
        if (recentFailures >= 10) {
          await prisma.auditLog.create({
            data: {
              entity: "LOGIN",
              entityId: phone,
              action: "LOGIN_THROTTLED",
              screen: "login",
              actorName: phone,
              after: { failuresInWindow: recentFailures },
            },
          });
          await settle();
          return null;
        }
        if (recentFailures > 0) {
          await new Promise((r) => setTimeout(r, Math.min(2000, recentFailures * 200)));
        }
        const fail = async (reason: string) => {
          await prisma.auditLog.create({
            data: { entity: "LOGIN", entityId: phone, action: "LOGIN_FAILED", screen: "login", actorName: phone, after: { reason } },
          });
          await settle();
          return null;
        };

        const user = await prisma.user.findUnique({
          where: { phone },
          // A role invented on the roles screen has no enum label; the header
          // shows the role's own name instead of the enum base it falls back to.
          include: { roleRef: { select: { name: true } } },
        });

        if (!user || !user.isActive) return await fail(user ? "inactive" : "unknown-phone");

        const isValid = await compare(password, user.passwordHash);
        if (!isValid) return await fail("wrong-password");

        await prisma.auditLog.create({
          data: {
            entity: "LOGIN",
            entityId: phone,
            action: "LOGIN_SUCCESS",
            screen: "login",
            actorId: user.id,
            actorName: user.name,
            actorRole: String(user.role),
            companyId: user.companyId ?? null,
          },
        });
        await settle();
        return {
          id: user.id,
          name: user.name,
          phone: user.phone,
          tokenVersion: user.tokenVersion,
          role: user.role,
          roleName: user.roleRef?.name ?? null,
          companyId: user.companyId,
        };
      },
    }),
  ],
  events: {
    async signOut(message: { session?: unknown; token?: Record<string, unknown> | null }) {
      const token = message.token ?? null;
      // Signing out has to end the session, not just clear the cookie: the
      // version is bumped so a copied token stops matching the user row.
      try {
        const userId = (token?.id as string | undefined) ?? null;
        if (userId) {
          await prisma.user.update({ where: { id: userId }, data: { tokenVersion: { increment: 1 } } });
        }
      } catch {
        // Never block a sign-out on this.
      }
      // The audit log had no LOGOUT rows at all: every sign-out now leaves one.
      try {
        await prisma.auditLog.create({
          data: {
            entity: "LOGIN",
            entityId: (token?.phone as string | undefined) ?? null,
            action: "LOGOUT",
            screen: "login",
            actorId: (token?.id as string | undefined) ?? null,
            actorName: (token?.name as string | undefined) ?? null,
            actorRole: token?.role ? String(token.role) : null,
            companyId: (token?.companyId as string | undefined) ?? null,
          },
        });
      } catch {
        // A failed audit write must never block a sign-out.
      }
    },
  },
  session: { strategy: "jwt", maxAge: 12 * 60 * 60 },
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.id = user.id;
        token.role = (user as { role: string }).role;
        token.roleName = (user as { roleName?: string | null }).roleName ?? null;
        token.companyId = (user as { companyId: string | null }).companyId;
        token.phone = (user as { phone?: string }).phone;
        token.tokenVersion = (user as { tokenVersion?: number }).tokenVersion ?? 0;
      }
      return token;
    },
    async session({ session, token }) {
      if (session.user) {
        session.user.id = token.id as string;
        (session.user as { role: string }).role = token.role as string;
        (session.user as { companyId: string | null }).companyId =
          token.companyId as string | null;
        (session.user as { phone?: string }).phone = token.phone as string | undefined;
        (session.user as { roleName?: string | null }).roleName =
          (token.roleName as string | null | undefined) ?? null;
        (session.user as { tokenVersion?: number }).tokenVersion =
          typeof token.tokenVersion === "number" ? token.tokenVersion : 0;
      }
      return session;
    },
  },
});
