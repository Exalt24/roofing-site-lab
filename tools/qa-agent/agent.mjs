#!/usr/bin/env node
// QA agent for a running website: explore it, have a model plan test cases in a closed grammar, validate them, run them in
// Chromium, and (optionally) heal cases whose element moved. Usage:
//   node tools/qa-agent/agent.mjs all --base http://127.0.0.1:4321 --out tools/qa-agent/runs/<name> [--max-cases 12] [--no-heal]
//   node tools/qa-agent/agent.mjs run --base http://127.0.0.1:4321 --out tools/qa-agent/runs/<name>      (re-runs the saved cases.json, no model)
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { askClaude, runCase } from "./lib.mjs";
import { explore } from "./explore.mjs";
import { plan } from "./plan.mjs";
import { healCase } from "./heal.mjs";

const require = createRequire(import.meta.url);

export function loadPlaywright() {
  try { return require("playwright"); } catch { return require(path.resolve(process.cwd(), "node_modules/playwright")); }
}

export async function runAll({ browser, base, cases, concurrency = 1 }) {
  const results = [];
  for (const c of cases) results.push(await runCase(browser, base, c));
  return results;
}

export function reportMarkdown({ base, cases, results, heals, rejected, asked }) {
  const pass = results.filter((r) => r.status === "pass").length;
  const lines = [`# QA agent run`, ``, `Base: ${base}`, ``, `The model proposed ${asked ?? "?"} cases; ${cases.length} passed validation and ${rejected.length} were refused. ${pass} of ${results.length} cases pass.`, ``, `| Case | Result | Detail |`, `|---|---|---|`];
  for (const r of results) {
    const h = heals.find((x) => x.id === r.id);
    const detail = r.status === "pass" ? (h && h.healed ? "passed after a heal, review it" : "") : `step ${r.failedStep + 1}: ${r.error}${h ? ` (heal: ${h.decision}, ${h.reason})` : ""}`;
    lines.push(`| ${r.id} | ${h && h.healed ? "healed" : r.status} | ${detail.replace(/\|/g, "/")} |`);
  }
  if (rejected.length) { lines.push(``, `## Refused by the validator`, ``); for (const x of rejected) lines.push(`- ${x.id}: ${x.problems.join("; ")}`); }
  const healed = heals.filter((h) => h.healed);
  if (healed.length) { lines.push(``, `## Heals to review`, ``); for (const h of healed) lines.push(`- ${h.id}: ${JSON.stringify(h.before)} became ${JSON.stringify(h.by)} (${h.reason})`); }
  return lines.join("\n") + "\n";
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const opt = (k, d) => { const i = rest.indexOf(`--${k}`); return i === -1 ? d : rest[i + 1]; };
  const base = opt("base", "http://127.0.0.1:4321");
  const out = path.resolve(opt("out", "tools/qa-agent/runs/latest"));
  const maxCases = Number(opt("max-cases", "12"));
  fs.mkdirSync(out, { recursive: true });
  const save = (n, v) => fs.writeFileSync(path.join(out, n), typeof v === "string" ? v : JSON.stringify(v, null, 2) + "\n");
  const { chromium } = loadPlaywright();
  const browser = await chromium.launch();
  try {
    let cases, rejected = [], asked;
    if (cmd === "all") {
      const exploration = await explore({ browser, base });
      save("exploration.json", exploration);
      console.log(`explored ${exploration.pages.length} pages`);
      const planned = await plan({ exploration, ask: async (p) => askClaude(p), maxCases });
      cases = planned.valid; rejected = planned.rejected; asked = planned.asked;
      save("cases.json", cases); save("rejected.json", rejected);
      console.log(`model proposed ${asked}, ${cases.length} valid, ${rejected.length} refused`);
    } else if (cmd === "run") {
      cases = JSON.parse(fs.readFileSync(path.join(out, "cases.json"), "utf8"));
    } else { console.error("usage: agent.mjs all|run --base URL --out DIR"); process.exit(2); }
    let results = await runAll({ browser, base, cases });
    save("results.json", results);
    const heals = [];
    if (!rest.includes("--no-heal")) {
      for (const r of results.filter((x) => x.status === "fail")) {
        const c = cases.find((k) => k.id === r.id);
        const h = await healCase({ browser, base, c, result: r, ask: async (p) => askClaude(p) });
        heals.push({ id: r.id, ...h, healedCase: undefined, rerun: undefined });
        if (h.healed) { results = results.map((x) => (x.id === r.id ? h.rerun : x)); cases = cases.map((k) => (k.id === r.id ? h.healedCase : k)); }
      }
      save("heals.json", heals); save("results-after-heal.json", results); save("cases-after-heal.json", cases);
    }
    save("report.md", reportMarkdown({ base, cases, results, heals, rejected, asked }));
    const pass = results.filter((r) => r.status === "pass").length;
    console.log(`${pass} of ${results.length} cases pass`);
    process.exitCode = pass === results.length ? 0 : 1;
  } finally {
    await browser.close();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main().catch((e) => { console.error(e); process.exit(2); });
