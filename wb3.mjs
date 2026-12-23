import fs from "node:fs";
import pg from "/tmp/alex-copier/node_modules/pg/lib/index.js";
const url = fs.readFileSync("/home/sandbox/.vault/alex-copier-new-neon-neon-connection-string-database-url-546e1b/password","utf8").trim();
const c = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
await c.connect();
const q = async (label, sql) => { const r = await c.query(sql); console.log("==", label, r.rowCount); for (const row of r.rows) console.log(JSON.stringify(row)); };
await q("books", `select id, "companyId", "bookDate"::text as d, status, "bookBalance", "actualBalance", "handoverAmount", "closedAt"::text from "WorkshopDailyBook" order by "bookDate" desc limit 8`);
await q("tx cols", `select column_name from information_schema.columns where table_name='WorkshopTransaction' order by ordinal_position`);
await c.end();
