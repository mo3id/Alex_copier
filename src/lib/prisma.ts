import { PrismaClient } from "@/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

const globalForPrisma = globalThis as unknown as { prisma: PrismaClient };

function createPrismaClient() {
  const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL! });
  return new PrismaClient({ adapter });
}

export const prisma = globalForPrisma.prisma || createPrismaClient();

// Cached in production too, not only in development. Without this every cold
// serverless instance built its own client and its own connection pool, so a
// request paid for a fresh TCP and TLS handshake to the database before it read
// anything. The instance is reused for as long as the process lives, which is
// exactly what the pool is for.
globalForPrisma.prisma = prisma;
