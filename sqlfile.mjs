import fs from "node:fs";
import postgres from "postgres";
const vault = "/home/sandbox/.vault/alex-copier-new-neon-neon-connection-string-database-url-546e1b/password";
const url = fs.readFileSync(vault, "utf8").trim();
const body = fs.readFileSync(process.argv[2], "utf8");
const sql = postgres(url, { ssl: "require", max: 1, idle_timeout: 5, connect_timeout: 30 });
try {
  await sql.unsafe(body);
  console.log("executed", process.argv[2]);
} catch (e) {
  console.error("FAILED:", e.message);
  process.exitCode = 1;
} finally {
  await sql.end({ timeout: 5 });
}
