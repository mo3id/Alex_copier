import fs from "node:fs";
import pg from "/tmp/alex-copier/node_modules/pg/lib/index.js";
const url = fs.readFileSync("/home/sandbox/.vault/alex-copier-new-neon-neon-connection-string-database-url-546e1b/password","utf8").trim();
const c = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
await c.connect();
const q = async (label, sql) => { const r = await c.query(sql); console.log("==", label, r.rowCount); for (const row of r.rows) console.log(JSON.stringify(row)); };
await q("cols", `select column_name, data_type from information_schema.columns where table_name='WorkshopDailyBook' order by ordinal_position`);
await q("book 21", `select * from "WorkshopDailyBook" where "bookDate" >= '2026-12-21' and "bookDate" < '2026-12-22'`);
await c.end();
