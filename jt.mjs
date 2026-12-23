import fs from "node:fs";
import pg from "/tmp/alex-copier/node_modules/pg/lib/index.js";
const url = fs.readFileSync("/home/sandbox/.vault/alex-copier-new-neon-neon-connection-string-database-url-546e1b/password","utf8").trim();
const c = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
await c.connect();
const q = async (label, sql) => { const r = await c.query(sql); console.log("==", label, r.rowCount); for (const row of r.rows) console.log(JSON.stringify(row)); };
await q("tables", `select table_name from information_schema.tables where table_schema='public' and (table_name ilike '%job%' or table_name ilike '%title%' or table_name ilike '%department%' or table_name ilike '%position%')`);
await q("employee jobTitle col", `select column_name from information_schema.columns where table_name='Employee' and (column_name ilike '%job%' or column_name ilike '%title%' or column_name ilike '%position%')`);
await c.end();
