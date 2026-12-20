/**
 * Seal every readable password already in the users table.
 *
 * Run once after deploying the encryption: reads each row whose copy is still
 * plain text, seals it, and reads it back to prove the sealed value opens to
 * exactly what was there. Rows already sealed are skipped, so the script is
 * safe to run again.
 *
 *   npx tsx scripts/encrypt-display-passwords.ts
 */
import { isSealedCredential, openCredential, sealCredential } from "../src/lib/credentials";

// The app's own client, so the script connects the way the app does (driver
// adapter + DATABASE_URL). A bare `new PrismaClient()` cannot connect at all
// under Prisma 7 and made this script impossible to run.
import { prisma } from "../src/lib/prisma";

async function main() {
  const users = await prisma.user.findMany({ select: { id: true, name: true, displayPassword: true } });
  let sealed = 0;
  let skipped = 0;
  const failures: string[] = [];

  for (const user of users) {
    const current = user.displayPassword;
    if (!current) {
      skipped += 1;
      continue;
    }
    if (isSealedCredential(current)) {
      skipped += 1;
      continue;
    }
    const sealedValue = sealCredential(current);
    if (!sealedValue || openCredential(sealedValue) !== current) {
      failures.push(`${user.name} (${user.id})`);
      continue;
    }
    await prisma.user.update({ where: { id: user.id }, data: { displayPassword: sealedValue } });
    // Read the row back: the write is only done when the stored value opens to
    // the password that was there before.
    const stored = await prisma.user.findUnique({ where: { id: user.id }, select: { displayPassword: true } });
    if (!stored?.displayPassword || openCredential(stored.displayPassword) !== current) {
      failures.push(`${user.name} (${user.id})`);
      continue;
    }
    sealed += 1;
  }

  console.log(`sealed ${sealed}, skipped ${skipped}, failed ${failures.length}`);
  if (failures.length > 0) {
    console.error("could not seal:", failures.join(", "));
    process.exitCode = 1;
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
