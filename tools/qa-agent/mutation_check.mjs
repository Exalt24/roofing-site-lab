// Proof that the agent's own tests can fail: break one guard at a time in a copy of the agent and require the tests to go red.
// Usage: node tools/qa-agent/mutation_check.mjs      (about a minute; the copies live in tools/qa-agent/.mutants and are removed afterwards)
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const MUTANTS = [
  ["lib.mjs", 'if (c.steps[0].do !== "goto")', "if (false)", "the first step may be anything"],
  ["lib.mjs", "if (asserts === 0)", "if (false)", "a case with no expectation is accepted"],
  ["lib.mjs", "!known.has(normPath(s.path))", "false", "a page nobody saw is accepted"],
  ["lib.mjs", "/^(html|body|\\*|body \\*)$/i", "/^$/", "a selector for the whole page is accepted"],
  ["lib.mjs", "if (seen.has(id)) problems.push", "if (false) problems.push", "a repeated case id is accepted"],
  ["heal.mjs", "if (n !== 1)", "if (n < 1)", "a locator matching two elements is accepted"],
  ["heal.mjs", "if (!LOCATOR_STEPS.includes(step.do))", "if (false)", "an expectation failure is sent to the model"],
  ["heal.mjs", "if (rerun.status !== \"pass\")", "if (false)", "a heal is accepted without its rerun passing"],
  ["heal.mjs", "okKind && !okKind(info.tag, info.type, info.role)", "false", "a div can stand in for a button"],
  ["heal.mjs", "if (problems.length) return", "if (false) return", "a malformed locator from the model is used"],
];

const root = path.join(here, ".mutants");
fs.rmSync(root, { recursive: true, force: true });
let killed = 0;
const survivors = [];
for (const [i, [file, from, to, what]] of MUTANTS.entries()) {
  const dir = path.join(root, String(i + 1));
  fs.mkdirSync(dir, { recursive: true });
  for (const f of fs.readdirSync(here)) {
    const src = path.join(here, f);
    if (f === ".mutants" || f === "runs" || !fs.statSync(src).isFile()) continue;
    fs.copyFileSync(src, path.join(dir, f));
  }
  fs.cpSync(path.join(here, "tests"), path.join(dir, "tests"), { recursive: true });
  const target = path.join(dir, file);
  const text = fs.readFileSync(target, "utf8");
  if (!text.includes(from)) throw new Error(`mutant ${i + 1}: "${from}" is not in ${file}`);
  fs.writeFileSync(target, text.replace(from, to));
  const r = spawnSync(process.execPath, ["--test", path.join(dir, "tests", "agent.test.mjs")], { encoding: "utf8", timeout: 120000 });
  const red = r.status !== 0;
  console.log(`${red ? "killed  " : "SURVIVED"} ${i + 1}/${MUTANTS.length} ${file}: ${what}`);
  if (red) killed++; else survivors.push(what);
}
fs.rmSync(root, { recursive: true, force: true });
console.log(`killed ${killed} of ${MUTANTS.length}`);
process.exit(survivors.length ? 1 : 0);
