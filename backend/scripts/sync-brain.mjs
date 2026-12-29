// Copies the app's planning code to the server, so both think the same way.
// The backend deploys on its own (Render), so it can't import from frontend/.
//
//   node backend/scripts/sync-brain.mjs           copy
//   node backend/scripts/sync-brain.mjs --check   fail if a copy is stale
//
// Starts from the files the brain uses and follows their imports.
import { readFileSync, writeFileSync, mkdirSync, readdirSync, rmSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const FROM = path.join(here, "../../frontend/src");
const TO = path.join(here, "../src/brain/shared");
const ROOTS = ["brainPlan.js", "brainLearn.js", "brainWeek.js", "taskGuess.js", "focusLimits.js", "profile.js", "tellBrain.js", "askData.js"];
const NOTE = "// COPY of frontend/src - do not edit here. See backend/scripts/sync-brain.mjs.\n";

export function wanted() {
  const files = new Map();
  const visit = (name) => {
    if (files.has(name)) return;
    const text = readFileSync(path.join(FROM, name), "utf8");
    files.set(name, NOTE + text);
    for (const m of text.matchAll(/from "\.\/([\w.]+)"/g)) visit(m[1]);
  };
  ROOTS.forEach(visit);
  return files;
}

export function stale() {
  const files = wanted();
  const old = existsSync(TO) ? readdirSync(TO) : [];
  return [...[...files].filter(([n, t]) => !old.includes(n) || readFileSync(path.join(TO, n), "utf8") !== t).map(([n]) => n), ...old.filter((n) => !files.has(n))];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.includes("--check")) {
    const s = stale();
    if (s.length) {
      console.error(`Stale: ${s.join(", ")}. Run: node backend/scripts/sync-brain.mjs`);
      process.exit(1);
    }
  } else {
    rmSync(TO, { recursive: true, force: true });
    mkdirSync(TO, { recursive: true });
    for (const [n, t] of wanted()) writeFileSync(path.join(TO, n), t);
    console.log(`Copied ${wanted().size} files`);
  }
}
