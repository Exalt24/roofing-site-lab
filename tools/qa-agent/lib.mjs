// Shared pieces of the QA agent: locators, the step grammar, the case validator, the step runner and the language model call.
// The model never writes code. It answers in a small JSON grammar, the validator refuses anything outside it, and only
// the runner touches the browser.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const ACTIONS = ["goto", "fill", "click", "expect_visible", "expect_text", "expect_url", "expect_count_at_least", "expect_attr", "expect_invalid"];
export const LOCATOR_STEPS = ["fill", "click", "expect_visible", "expect_attr", "expect_invalid"]; // the only steps a heal may touch
const BY_KEYS = ["role", "label", "text", "css", "testid"];
const MAX_STEPS = 12;
const STEP_TIMEOUT = Number(process.env.QA_STEP_TIMEOUT) || 4000; // the tests lower it so a deliberate failure does not wait four seconds

// ---- locators ---------------------------------------------------------------------------------------------------

export function describeBy(by) {
  if (!by) return "the page";
  if (by.role) return `role ${by.role}${by.name ? ` named "${by.name}"` : ""}`;
  if (by.label) return `label "${by.label}"`;
  if (by.text) return `text "${by.text}"`;
  if (by.css) return `css ${by.css}`;
  if (by.testid) return `test id ${by.testid}`;
  return JSON.stringify(by);
}

export function locatorFrom(page, by) {
  if (by.role) return page.getByRole(by.role, by.name ? { name: by.name } : {});
  if (by.label) return page.getByLabel(by.label);
  if (by.text) return page.getByText(by.text);
  if (by.testid) return page.getByTestId(by.testid);
  return page.locator(by.css);
}

function byProblems(by, where) {
  const out = [];
  if (!by || typeof by !== "object" || Array.isArray(by)) return [`${where}: needs a "by" object`];
  const keys = BY_KEYS.filter((k) => by[k] !== undefined);
  if (keys.length !== 1) out.push(`${where}: "by" needs exactly one of role, label, text, css, testid (got ${keys.join(", ") || "none"})`);
  for (const k of keys) if (typeof by[k] !== "string" || !by[k].trim()) out.push(`${where}: by.${k} must be a non-empty string`);
  if (by.role && by.name !== undefined && typeof by.name !== "string") out.push(`${where}: by.name must be a string`);
  if (by.css && /^(html|body|\*|body \*)$/i.test(by.css.trim())) out.push(`${where}: css selector "${by.css}" matches the whole page`);
  return out;
}

export function checkBy(by) { return byProblems(by, "by"); }

// ---- the case validator -----------------------------------------------------------------------------------------

// cases: whatever the model returned. knownPaths: the paths the explorer saw. Returns { valid, rejected }.
export function validateCases(cases, knownPaths) {
  const known = new Set(knownPaths);
  const valid = [];
  const rejected = [];
  if (!Array.isArray(cases)) return { valid, rejected: [{ id: "(response)", problems: ["the answer is not a JSON array"] }] };
  const seen = new Set();
  for (const [i, c] of cases.entries()) {
    const id = c && typeof c.id === "string" && c.id.trim() ? c.id.trim() : `case-${i + 1}`;
    const problems = [];
    if (!c || typeof c !== "object") problems.push("not an object");
    else {
      if (seen.has(id)) problems.push(`duplicate id ${id}`);
      if (typeof c.title !== "string" || !c.title.trim()) problems.push("needs a title");
      if (!Array.isArray(c.steps) || c.steps.length === 0) problems.push("needs steps");
      else if (c.steps.length > MAX_STEPS) problems.push(`more than ${MAX_STEPS} steps`);
      else {
        if (c.steps[0].do !== "goto") problems.push("the first step must be a goto");
        let asserts = 0;
        for (const [j, s] of c.steps.entries()) {
          const where = `step ${j + 1}`;
          if (!s || !ACTIONS.includes(s.do)) { problems.push(`${where}: unknown action ${JSON.stringify(s && s.do)}`); continue; }
          if (s.do.startsWith("expect_")) asserts++;
          if (s.do === "goto") {
            if (typeof s.path !== "string" || !s.path.startsWith("/")) problems.push(`${where}: goto needs a path starting with /`);
            else if (!known.has(normPath(s.path))) problems.push(`${where}: goto ${s.path} is not a page the explorer saw`);
          } else if (s.do === "fill") {
            problems.push(...byProblems(s.by, where));
            if (typeof s.value !== "string") problems.push(`${where}: fill needs a string value`);
          } else if (s.do === "click" || s.do === "expect_visible" || s.do === "expect_invalid") {
            problems.push(...byProblems(s.by, where));
          } else if (s.do === "expect_text") {
            if (s.by) problems.push(...byProblems(s.by, where));
            if (typeof s.contains !== "string" || !s.contains.trim()) problems.push(`${where}: expect_text needs a contains string`);
          } else if (s.do === "expect_url") {
            if (typeof s.matches !== "string" || !s.matches.trim()) problems.push(`${where}: expect_url needs a matches string`);
          } else if (s.do === "expect_count_at_least") {
            problems.push(...byProblems(s.by, where));
            if (!Number.isInteger(s.n) || s.n < 1) problems.push(`${where}: n must be a whole number of at least 1`);
          } else if (s.do === "expect_attr") {
            problems.push(...byProblems(s.by, where));
            if (typeof s.attr !== "string" || typeof s.contains !== "string") problems.push(`${where}: expect_attr needs attr and contains`);
          }
        }
        if (asserts === 0) problems.push("a case with no expect step proves nothing");
      }
    }
    if (problems.length) rejected.push({ id, problems });
    else { valid.push({ id, title: c.title.trim(), why: typeof c.why === "string" ? c.why : "", steps: c.steps }); seen.add(id); }
  }
  return { valid, rejected };
}

export function normPath(p) {
  const u = new URL(p, "http://x");
  let out = u.pathname;
  if (out.length > 1 && out.endsWith("/")) out = out.slice(0, -1);
  return out;
}

// ---- running one step and one case ------------------------------------------------------------------------------

async function pollText(read, contains, timeout) {
  const end = Date.now() + timeout;
  let last = "";
  while (Date.now() < end) {
    last = await read();
    if (last.toLowerCase().includes(contains.toLowerCase())) return;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`text "${contains}" not found; the element held "${last.slice(0, 160).replace(/\s+/g, " ")}"`);
}

export async function runStep(page, base, s) {
  switch (s.do) {
    case "goto": {
      const res = await page.goto(new URL(s.path, base).href, { waitUntil: "domcontentloaded", timeout: 15000 });
      if (!res || res.status() >= 400) throw new Error(`goto ${s.path} answered ${res ? res.status() : "nothing"}`);
      return;
    }
    case "fill": await locatorFrom(page, s.by).fill(s.value, { timeout: STEP_TIMEOUT }); return;
    case "click": {
      await locatorFrom(page, s.by).click({ timeout: STEP_TIMEOUT });
      await page.waitForLoadState("domcontentloaded").catch(() => {});
      return;
    }
    case "expect_visible": await locatorFrom(page, s.by).waitFor({ state: "visible", timeout: STEP_TIMEOUT }); return;
    case "expect_text": {
      const read = s.by ? () => locatorFrom(page, s.by).innerText({ timeout: STEP_TIMEOUT }) : () => page.locator("body").innerText();
      await pollText(read, s.contains, STEP_TIMEOUT);
      return;
    }
    case "expect_url": {
      const end = Date.now() + STEP_TIMEOUT;
      while (Date.now() < end) {
        if (page.url().includes(s.matches)) return;
        await new Promise((r) => setTimeout(r, 150));
      }
      throw new Error(`url ${page.url()} does not contain ${s.matches}`);
    }
    case "expect_count_at_least": {
      const end = Date.now() + STEP_TIMEOUT;
      let n = 0;
      while (Date.now() < end) {
        n = await locatorFrom(page, s.by).count();
        if (n >= s.n) return;
        await new Promise((r) => setTimeout(r, 150));
      }
      throw new Error(`found ${n} of ${describeBy(s.by)}, wanted at least ${s.n}`);
    }
    case "expect_attr": {
      const v = await locatorFrom(page, s.by).getAttribute(s.attr, { timeout: STEP_TIMEOUT });
      if (v === null || !v.includes(s.contains)) throw new Error(`attribute ${s.attr} is ${JSON.stringify(v)}, wanted it to contain ${JSON.stringify(s.contains)}`);
      return;
    }
    case "expect_invalid": {
      const ok = await locatorFrom(page, s.by).evaluate((el) => (typeof el.checkValidity === "function" ? el.checkValidity() : true), undefined, { timeout: STEP_TIMEOUT });
      if (ok) throw new Error(`${describeBy(s.by)} is valid, wanted the browser to flag it invalid`);
      return;
    }
    default: throw new Error(`unknown action ${s.do}`);
  }
}

// Runs one case in a fresh browser context. Returns { id, status, failedStep, error, url }.
export async function runCase(browser, base, c) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  const consoleErrors = [];
  page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text().slice(0, 200)); });
  const out = { id: c.id, title: c.title, status: "pass", failedStep: null, error: null, url: null, consoleErrors };
  try {
    for (const [i, s] of c.steps.entries()) {
      try { await runStep(page, base, s); }
      catch (e) { out.status = "fail"; out.failedStep = i; out.error = String(e.message || e).split("\n")[0].slice(0, 300); break; }
    }
    out.url = page.url();
  } finally {
    await ctx.close();
  }
  return out;
}

// ---- the language model -----------------------------------------------------------------------------------------

export function extractJson(text) {
  const t = String(text).trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fence ? fence[1] : t;
  const start = Math.min(...["[", "{"].map((c) => (body.indexOf(c) === -1 ? Infinity : body.indexOf(c))));
  if (!Number.isFinite(start)) throw new Error("no JSON in the model answer");
  const close = body[start] === "[" ? "]" : "}";
  const end = body.lastIndexOf(close);
  return JSON.parse(body.slice(start, end + 1));
}

// The real model: the Claude Code CLI in print mode, run from an empty folder so it reads no project files and has nothing to edit.
export function askClaude(prompt) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "qa-agent-"));
  const r = spawnSync("claude", ["-p", "Follow the instructions on standard input and answer with the JSON only."], {
    input: prompt, cwd, encoding: "utf8", timeout: 240000, maxBuffer: 16 * 1024 * 1024,
  });
  try { fs.rmSync(cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* the folder is empty and in the temp folder; a locked handle is not a reason to lose the answer */ }
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`claude exited ${r.status}: ${(r.stderr || "").slice(0, 300)}`);
  return extractJson(r.stdout);
}
