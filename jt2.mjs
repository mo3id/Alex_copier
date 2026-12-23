import fs from "node:fs";
import pg from "/tmp/alex-copier/node_modules/pg/lib/index.js";
const url = fs.readFileSync("/home/sandbox/.vault/alex-copier-new-neon-neon-connection-string-database-url-546e1b/password","utf8").trim();
const c = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
await c.connect();
const q = async (label, sql) => { const r = await c.query(sql); console.log("==", label, r.rowCount); for (const row of r.rows) console.log(JSON.stringify(row)); };
await q("jobtitles", `select id, name, "nameAr", "isActive" from "JobTitle" order by name limit 25`);
await q("counts", `select (select count(*)::int from "JobTitle") jt, (select count(*)::int from "Employee") emp, (select count(distinct "jobTitleId")::int from "Employee") used, (select count(*)::int from "Department") dept`);
await c.end();
