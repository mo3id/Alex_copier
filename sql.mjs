import fs from "node:fs";
import postgres from "postgres";

const vault = "/home/sandbox/.vault/alex-copier-new-neon-neon-connection-string-database-url-546e1b/password";
const url = fs.readFileSync(vault, "utf8").trim();
const query = process.argv[2];
if (!query) {
  console.error('usage: node sql.mjs "SELECT ..."');
  process.exit(1);
}
const sql = postgres(url, { ssl: "require", max: 1, idle_timeout: 5, connect_timeout: 20 });
try {
  const rows = await sql.unsafe(query);
  for (const row of rows) console.log(JSON.stringify(row));
  if (rows.length === 0) console.log("(no rows)");
} finally {
  await sql.end({ timeout: 5 });
}
