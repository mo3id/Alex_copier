import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { compare } from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { authConfig } from "@/auth.config";
import {
  accountDelayMs,
  failureRowsToRecord,
  failedAttemptDelayMs,
  ipDelayMs,
  LOGIN_WINDOW_MS,
} from "@/lib/login-throttle";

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
        //
        // A correct password is ALWAYS accepted. The earlier version refused
        // every attempt once ten failures had been recorded against a phone
        // number, which turned the throttle into a lockout anyone could trigger
        // by typing ten wrong passwords against a number they read off the users
        // screen. What a failure buys an attacker now is time, not a lock: the
        // delay grows with the failures and stops at a couple of seconds.
        //
        // Two counters, because one is not enough: per account (so a targeted
        // account slows down) and per source IP (so one client cannot walk the
        // whole user list at full speed). The IP counter only slows failed
        // attempts, so a colleague signing in correctly from the same network is
        // not delayed by someone else's failures.
        const since = new Date(Date.now() - LOGIN_WINDOW_MS);
        const clientIp = await callerIp();
        const [accountFailures, ipFailures] = await Promise.all([
          prisma.auditLog.count({
            where: { entity: "LOGIN", entityId: phone, action: "LOGIN_FAILED", createdAt: { gte: since } },
          }),
          clientIp
            ? prisma.auditLog.count({
                where: { entity: "LOGIN_IP", entityId: clientIp, action: "LOGIN_FAILED", createdAt: { gte: since } },
              })
            : Promise.resolve(0),
        ]);
        // Failures are counted per account and per IP, but the audit table only
        // keeps the first few rows of each window: the counter saturates where
        // the delay saturates, so an attacker cannot bloat the log while the
        // throttle still sees "many failures".
        const accountDelay = accountDelayMs(accountFailures);
        const ipDelay = ipDelayMs(ipFailures);

        const wait = async (delay: number) => {
          if (delay > 0) await new Promise((r) => setTimeout(r, delay));
        };

        const recordFailure = async (reason: string) => {
          const keep = failureRowsToRecord({
            accountFailures,
            ipFailures,
            hasIp: Boolean(clientIp),
          });
          const rows: { entity: string; entityId: string }[] = [];
          if (keep.account) rows.push({ entity: "LOGIN", entityId: phone });
          if (keep.ip) rows.push({ entity: "LOGIN_IP", entityId: clientIp as string });
          if (rows.length > 0) {
            await prisma.auditLog.createMany({
              data: rows.map((row) => ({
                entity: row.entity,
                entityId: row.entityId,
                action: "LOGIN_FAILED",
                screen: "login",
                actorName: phone,
                after: { reason },
              })),
            });
          }
        };
        const fail = async (reason: string) => {
          await recordFailure(reason);
          await wait(failedAttemptDelayMs(accountFailures, ipFailures));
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

        // A correct password gets in even after a burst of failures against this
        // account: it waits out the same progressive delay, then succeeds.
        await wait(accountDelay);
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

/**
 * The address the login attempt came from, for the per-source throttle.
 *
 * Behind the host's proxy the first entry of x-forwarded-for is the client.
 * A missing header is not an error: the account counter still applies.
 */
async function callerIp(): Promise<string | null> {
  try {
    const { headers } = await import("next/headers");
    const store = await headers();
    const forwarded = store.get("x-forwarded-for");
    if (forwarded) return forwarded.split(",")[0].trim() || null;
    return store.get("x-real-ip") ?? null;
  } catch {
    return null;
  }
}
