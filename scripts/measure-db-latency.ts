/**
 * Measure: how long a round trip to the database takes from here, and what a
 * page's worth of queries costs.
 *
 * Read-only. Prints timings, never the connection string. The host is reported
 * only as a region token, because that is what decides whether the function
 * region and the database region are on the same continent.
 *
 *   DATABASE_URL="$(cat <vault path>)" npx tsx scripts/measure-db-latency.ts
 */

import { PrismaClient } from "../src/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error("DATABASE_URL is not set.");
  process.exit(1);
}

const region = connectionString.match(/([a-z]{2}-[a-z]+-\d)/)?.[1] ?? "unknown";
const host = (() => {
  try {
    return new URL(connectionString).hostname;
  } catch {
    return "";
  }
})();
console.log(`database host region token: ${region}`);
console.log(`pooled connection: ${/pooler/.test(host)}`);

const adapter = new PrismaPg({ connectionString });
const prisma = new PrismaClient({ adapter });

function stats(samples: number[]) {
  const sorted = [...samples].sort((a, b) => a - b);
  const avg = samples.reduce((sum, value) => sum + value, 0) / samples.length;
  return { min: Math.round(sorted[0]), avg: Math.round(avg), max: Math.round(sorted[sorted.length - 1]) };
}

async function timed<T>(run: () => Promise<T>): Promise<[number, T]> {
  const started = process.hrtime.bigint();
  const value = await run();
  const ms = Number(process.hrtime.bigint() - started) / 1e6;
  return [ms, value];
}

async function main() {
  // Warm the pool first: the first query pays the TCP and TLS handshake, and
  // that one number would swamp the rest.
  const [coldMs] = await timed(() => prisma.$queryRaw`SELECT 1`);
  console.log(`first query (handshake included): ${Math.round(coldMs)} ms`);

  const samples: number[] = [];
  for (let index = 0; index < 15; index += 1) {
    const [ms] = await timed(() => prisma.$queryRaw`SELECT 1`);
    samples.push(ms);
  }
  console.log(`SELECT 1 round trip: min ${stats(samples).min} ms, avg ${stats(samples).avg} ms, max ${stats(samples).max} ms over ${samples.length}`);

  // The two queries behind the roles screen, plus the auth read it does first.
  const [rolesMs, roles] = await timed(() =>
    prisma.role.findMany({
      select: { id: true, key: true, name: true, isSystem: true, _count: { select: { users: true } } },
    }),
  );
  console.log(`roles list query: ${Math.round(rolesMs)} ms, ${roles.length} role(s)`);

  const firstRole = roles[0];
  if (firstRole) {
    const [permMs] = await timed(() =>
      Promise.all([
        prisma.role.findUnique({
          where: { id: firstRole.id },
          include: {
            pages: { select: { pageId: true, canView: true } },
            actionPermissions: { select: { actionId: true, isAllowed: true } },
            _count: { select: { users: true } },
          },
        }),
        prisma.page.findMany({
          where: { isActive: true },
          include: { actions: { where: { isActive: true }, orderBy: { sortOrder: "asc" } } },
          orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
        }),
      ]),
    );
    console.log(`role permissions query (2 in parallel): ${Math.round(permMs)} ms`);
  }

  // A ten-query page, which is what the app does on a screen that reads a few
  // tables: this is the number that matters for "how slow is one page".
  const [tenMs] = await timed(async () => {
    for (let index = 0; index < 10; index += 1) await prisma.$queryRaw`SELECT 1`;
  });
  console.log(`10 sequential round trips: ${Math.round(tenMs)} ms`);
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
