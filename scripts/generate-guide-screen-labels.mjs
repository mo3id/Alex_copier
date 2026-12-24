import fs from "node:fs";
import path from "node:path";

const dict = JSON.parse(fs.readFileSync("src/i18n/ar.json", "utf8"));
const flat = {};
const walk = (obj, prefix = "") => {
  for (const [k, v] of Object.entries(obj)) {
    if (v && typeof v === "object") walk(v, prefix ? `${prefix}.${k}` : k);
    else flat[prefix ? `${prefix}.${k}` : k] = v;
  }
};
walk(dict);

const pages = [];
const root = "src/app/(dashboard)";
const visit = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) visit(full);
    else if (entry.name === "page.tsx") pages.push(full);
  }
};
visit(root);

const routeOf = (file) => {
  const rel = path.relative(root, path.dirname(file));
  return rel === "" ? "/" : `/${rel.split(path.sep).join("/")}`;
};

const stringsIn = (block) =>
  [...block.matchAll(/t\("([^"]+)"\)/g)]
    .map((m) => flat[m[1]])
    .filter((v) => typeof v === "string" && v.trim() && v.length < 60);

const out = {};
for (const file of pages) {
  const src = fs.readFileSync(file, "utf8");
  const buttons = [];
  for (const m of src.matchAll(/<button[\s\S]{0,800}?<\/button>/g)) buttons.push(...stringsIn(m[0]));
  const fields = [];
  for (const m of src.matchAll(/<label[\s\S]{0,400}?<\/label>/g)) fields.push(...stringsIn(m[0]));
  const clean = (list) => [...new Set(list.map((v) => v.replace(/\s+/g, " ").trim()))].filter((v) => v && !/^\d+$/.test(v));
  const route = routeOf(file);
  const entry = { buttons: clean(buttons).slice(0, 24), fields: clean(fields).slice(0, 24) };
  if (entry.buttons.length || entry.fields.length) out[route] = entry;
}

// Screen name → route, from the sidebar the person actually clicks.
const sidebar = fs.readFileSync("src/components/Sidebar.tsx", "utf8");
const navLabelRoute = {};
for (const m of sidebar.matchAll(/\{ key: "([^"]+)", href: "([^"]+)"/g)) {
  const label = flat[`navigation.${m[1].replace(/^navigation\./, "")}`];
  if (typeof label === "string" && label.trim() && !(label in navLabelRoute)) navLabelRoute[label] = m[2];
}

const header = `/**
 * The buttons and fields of each screen, read from the screen's own source.
 *
 * A guide has to name the buttons and fields the person will actually see, and
 * a name written from memory is how «افتح سداد» ended up in the customers guide
 * when no button is called that. This file is generated from the page source
 * and the Arabic dictionary, so every name here is a name the screen prints.
 *
 * Regenerate with: node scripts/generate-guide-screen-labels.mjs
 */
export type ScreenLabels = { buttons: string[]; fields: string[] };

export const SCREEN_LABELS_BY_ROUTE: Record<string, ScreenLabels> = `;
fs.mkdirSync("scripts", { recursive: true });
fs.writeFileSync(
  "scripts/generate-guide-screen-labels.mjs",
  fs.readFileSync("/tmp/gen-guide-labels.mjs", "utf8"),
);
fs.writeFileSync(
  "src/lib/guide-screen-labels.ts",
  `${header}${JSON.stringify(out, null, 2)};\n\n/** The name the sidebar prints for each screen, so a guide can find its page. */\nexport const NAV_LABEL_ROUTE: Record<string, string> = ${JSON.stringify(navLabelRoute, null, 2)};\n`,
);
console.log("routes", Object.keys(out).length, "sample", Object.keys(out).slice(0, 8));
