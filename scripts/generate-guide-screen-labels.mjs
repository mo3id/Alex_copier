/**
 * Generates src/lib/guide-screen-labels.ts: the buttons and fields each screen
 * prints, plus the name the sidebar gives each route.
 *
 * A guide must name the buttons and fields the person will actually see. A name
 * written from memory is how «افتح سداد» ended up in the customers guide when no
 * button is called that, so every name here is read from the screen's own source
 * and the Arabic dictionary.
 *
 * A page is often a thin wrapper around a component, which renders others, so
 * the imports are followed a few levels deep (capped) before the buttons and
 * labels are collected.
 */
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

const ROOT = "src/app/(dashboard)";
const pages = [];
const visit = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) visit(full);
    else if (entry.name === "page.tsx") pages.push(full);
  }
};
visit(ROOT);

const routeOf = (file) => {
  const rel = path.relative(ROOT, path.dirname(file));
  return rel === "" ? "/" : `/${rel.split(path.sep).join("/")}`;
};

/** The page's own source plus the components it renders, a few levels deep. */
const sourcesFor = (file) => {
  const texts = [];
  const seen = new Set();
  const queue = [file];
  while (queue.length && texts.length < 14) {
    const current = queue.shift();
    if (seen.has(current) || !fs.existsSync(current)) continue;
    seen.add(current);
    const text = fs.readFileSync(current, "utf8");
    texts.push(text);
    for (const match of text.matchAll(/from "([^"]+)"/g)) {
      const spec = match[1];
      if (!spec.startsWith(".") && !spec.startsWith("@/")) continue;
      const base = spec.startsWith("@/")
        ? path.join("src", spec.slice(2))
        : path.join(path.dirname(current), spec);
      for (const candidate of [`${base}.tsx`, path.join(base, "index.tsx"), path.join(base, "page.tsx")]) {
        if (fs.existsSync(candidate)) {
          queue.push(candidate);
          break;
        }
      }
    }
  }
  return texts.join("\n");
};

const stringsIn = (block) =>
  [...block.matchAll(/t\("([^"]+)"\)/g)]
    .map((m) => flat[m[1]])
    .filter((v) => typeof v === "string" && v.trim() && v.length < 60);

const clean = (list) =>
  [...new Set(list.map((v) => v.replace(/\s+/g, " ").trim()))].filter((v) => v && !/^\d+$/.test(v));

const screens = {};
for (const file of pages) {
  const src = sourcesFor(file);
  const buttons = [];
  for (const m of src.matchAll(/<button[\s\S]{0,800}?<\/button>/g)) buttons.push(...stringsIn(m[0]));
  const fields = [];
  for (const m of src.matchAll(/<label[\s\S]{0,400}?<\/label>/g)) fields.push(...stringsIn(m[0]));
  const entry = { buttons: clean(buttons).slice(0, 24), fields: clean(fields).slice(0, 24) };
  if (entry.buttons.length || entry.fields.length) screens[routeOf(file)] = entry;
}

const sidebar = fs.readFileSync("src/components/Sidebar.tsx", "utf8");
const navLabelRoute = {};
for (const m of sidebar.matchAll(/\{ key: "([^"]+)", href: "([^"]+)"/g)) {
  const label = flat[`navigation.${m[1].replace(/^navigation\./, "")}`];
  if (typeof label === "string" && label.trim() && !(label in navLabelRoute)) navLabelRoute[label] = m[2];
}

const out = `/**
 * The buttons and fields of each screen, read from the screen's own source.
 *
 * A guide has to name the buttons and fields the person will actually see, and a
 * name written from memory is how «افتح سداد» ended up in the customers guide
 * when no button is called that. This file is generated from the page source and
 * the Arabic dictionary, so every name here is a name the screen prints.
 *
 * Regenerate with: node scripts/generate-guide-screen-labels.mjs
 */
export type ScreenLabels = { buttons: string[]; fields: string[] };

export const SCREEN_LABELS_BY_ROUTE: Record<string, ScreenLabels> = ${JSON.stringify(screens, null, 2)};

/** The name the sidebar prints for each screen, so a guide can find its page. */
export const NAV_LABEL_ROUTE: Record<string, string> = ${JSON.stringify(navLabelRoute, null, 2)};
`;
fs.writeFileSync("src/lib/guide-screen-labels.ts", out);
console.log("routes", Object.keys(screens).length, "nav", Object.keys(navLabelRoute).length);
