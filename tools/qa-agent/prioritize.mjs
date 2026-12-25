// Order saved test cases so the ones most likely to catch something run first. Two signals are measured (did the case fail
// last time, does it visit a page that changed since the last exploration) and the model may refine the order. The model's
// answer is accepted only when it is a complete reordering of the same case ids; anything else falls back to the measured score.
// Usage: node tools/qa-agent/prioritize.mjs --cases <cases.json> --results <results.json> --before <exploration.json> --after <exploration.json> [--model]
import fs from "node:fs";
import { pathToFileURL } from "node:url";
import { askClaude } from "./lib.mjs";

export function changedPages(before, after) {
  const old = new Map((before?.pages ?? []).map((p) => [p.path, JSON.stringify(p)]));
  const now = after?.pages ?? [];
  const changed = now.filter((p) => old.get(p.path) !== JSON.stringify(p)).map((p) => p.path);
  const gone = [...old.keys()].filter((k) => !now.some((p) => p.path === k));
  return [...changed, ...gone];
}

export function pagesOf(testCase) {
  const out = new Set();
  for (const s of testCase.steps) {
    if (s.do === "goto") out.add(s.path);
    if (s.do === "expect_url") out.add(s.matches);
  }
  return [...out];
}

const touches = (testCase, changed) => pagesOf(testCase).filter((p) => changed.some((c) => c === p || c === `${p}/` || `${c}/` === p));

export function score({ cases, results = [], changed = [] }) {
  const failed = new Set(results.filter((r) => r.status === "fail").map((r) => r.id));
  return cases
    .map((c, i) => {
      const hit = touches(c, changed);
      const reasons = [];
      if (failed.has(c.id)) reasons.push("failed last run");
      if (hit.length) reasons.push(`visits changed page ${hit.join(", ")}`);
      return { id: c.id, score: (failed.has(c.id) ? 2 : 0) + (hit.length ? 3 : 0), reasons, i };
    })
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .map(({ i, ...rest }) => rest);
}

export async function prioritize({ cases, results, changed, ask }) {
  const measured = score({ cases, results, changed });
  if (!ask) return { by: "measured", order: measured };
  const prompt = `Order these website test cases so the ones most likely to find a new defect run first.
Changed pages since the last run: ${JSON.stringify(changed)}
Cases with their measured signals: ${JSON.stringify(measured.map((m) => ({ id: m.id, signals: m.reasons, title: cases.find((c) => c.id === m.id).title })))}
Answer with JSON only: {"order":[{"id":"...","reason":"short reason"}]} listing every id exactly once.`;
  const answer = await ask(prompt);
  const ids = (answer?.order ?? []).map((o) => o.id);
  const complete = ids.length === cases.length && new Set(ids).size === ids.length && ids.every((id) => cases.some((c) => c.id === id));
  if (!complete) return { by: "measured", refused: "the model's order was not a complete reordering of the cases", order: measured };
  return { by: "model", order: answer.order.map((o) => ({ id: o.id, reason: String(o.reason ?? "") })) };
}

async function main() {
  const args = process.argv.slice(2);
  const read = (k) => { const i = args.indexOf(`--${k}`); return i === -1 ? undefined : JSON.parse(fs.readFileSync(args[i + 1], "utf8")); };
  const cases = read("cases");
  if (!cases) { console.error("usage: prioritize.mjs --cases cases.json [--results r.json] [--before e.json --after e.json] [--model]"); process.exit(2); }
  const before = read("before"), after = read("after");
  const changed = before && after ? changedPages(before, after) : [];
  const out = await prioritize({ cases, results: read("results") ?? [], changed, ask: args.includes("--model") ? async (p) => askClaude(p) : undefined });
  console.log(`changed pages: ${changed.join(", ") || "none"}`);
  console.log(`ordered by ${out.by}${out.refused ? ` (${out.refused})` : ""}`);
  out.order.forEach((o, n) => console.log(`${n + 1}. ${o.id}  ${o.reason ?? o.reasons.join("; ")}`));
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main().catch((e) => { console.error(e); process.exit(2); });
