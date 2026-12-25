// Tests for the QA agent. The model is replaced by a stand-in function, so these run offline: the validator, the explorer,
// the runner and the heal rules are checked against a small fixture site served from memory, with a passing case and a
// refusal for each rule. Run: node --test "tools/qa-agent/tests/*.test.mjs"
import "./fast_env.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { validateCases, runCase, extractJson, checkBy } from "../lib.mjs";
import { explore } from "../explore.mjs";
import { plan } from "../plan.mjs";
import { healCase } from "../heal.mjs";
import { serve } from "../static_server.mjs";
import { loadPlaywright } from "../agent.mjs";

const NAV = `<header><nav><a href="/">Home</a> <a href="/contact">Contact</a></nav></header>`;
const page = (body) => `<!doctype html><html lang="en"><head><title>t</title><meta name="description" content="d"></head><body>${NAV}<main>${body}</main><footer>f</footer></body></html>`;
const SITE = {
  "/": page(`<h1>Roofs</h1><a class="cta" href="/contact">Get a quote</a>`),
  "/contact": page(`<h1>Contact</h1><form action="/thanks" method="post"><label for="n">Name</label><input id="n" name="name" required><label for="e">Email</label><input id="e" name="email" type="email" required><button type="submit">Send</button></form>`),
};
const GOOD = { id: "quote-link", title: "the quote link opens the contact page", steps: [{ do: "goto", path: "/" }, { do: "click", by: { role: "link", name: "Get a quote" } }, { do: "expect_url", matches: "/contact" }] };

let browser, fixture;
test.before(async () => {
  browser = await loadPlaywright().chromium.launch();
  fixture = await serve(SITE);
});
test.after(async () => { await browser.close(); fixture.server.close(); });

const never = async () => { throw new Error("the model must not be asked"); };
const serveVariant = async (home) => serve({ ...SITE, "/": page(home) });

test("validator accepts a well formed case", () => {
  const { valid, rejected } = validateCases([GOOD], ["/", "/contact"]);
  assert.equal(valid.length, 1); assert.equal(rejected.length, 0);
});

test("validator refuses each kind of bad case", () => {
  const known = ["/", "/contact"];
  const cases = [
    { ...GOOD, id: "a", steps: [{ do: "goto", path: "/" }, { do: "eval", code: "1" }] },                                  // action outside the grammar
    { ...GOOD, id: "b", steps: [{ do: "goto", path: "/admin" }, { do: "expect_url", matches: "/admin" }] },              // page the explorer never saw
    { ...GOOD, id: "c", steps: [{ do: "goto", path: "/" }, { do: "expect_visible", by: { css: "body" } }] },             // selector for the whole page
    { ...GOOD, id: "d", steps: [{ do: "goto", path: "/" }, { do: "click", by: { role: "link", name: "x" } }] },          // nothing asserted
    { ...GOOD, id: "e", steps: [{ do: "click", by: { role: "link", name: "x" } }, { do: "expect_url", matches: "/" }] }, // does not start with goto
    { ...GOOD, id: "f", steps: [{ do: "goto", path: "/" }, { do: "click", by: { role: "link", text: "x" } }, { do: "expect_url", matches: "/" }] }, // two locator kinds
    { ...GOOD, id: "g", steps: [{ do: "goto", path: "/" }, ...Array(13).fill({ do: "expect_visible", by: { text: "Roofs" } })] }, // too long
    { ...GOOD, id: "h", steps: [{ do: "goto", path: "/" }, { do: "expect_count_at_least", by: { text: "Roofs" }, n: 0 }] },
  ];
  const { valid, rejected } = validateCases(cases, known);
  assert.equal(valid.length, 0);
  assert.deepEqual(rejected.map((r) => r.id).sort(), ["a", "b", "c", "d", "e", "f", "g", "h"]);
  assert.equal(validateCases({ not: "an array" }, known).valid.length, 0);
  assert.equal(validateCases([GOOD, GOOD], known).valid.length, 1); // a repeated id is refused
});

test("checkBy and extractJson", () => {
  assert.equal(checkBy({ role: "link", name: "x" }).length, 0);
  assert.ok(checkBy({}).length > 0);
  assert.deepEqual(extractJson("Here you go:\n```json\n[{\"a\":1}]\n```\nDone"), [{ a: 1 }]);
  assert.throws(() => extractJson("no json here"));
});

test("explorer reads the pages, the form and its required fields", async () => {
  const ex = await explore({ browser, base: fixture.base });
  assert.deepEqual(ex.pages.map((p) => p.path).sort(), ["/", "/contact"]);
  const contact = ex.pages.find((p) => p.path === "/contact");
  assert.equal(contact.forms.length, 1);
  assert.deepEqual(contact.forms[0].fields.map((f) => [f.label, f.required]), [["Name", true], ["Email", true]]);
  assert.deepEqual(contact.forms[0].submit, ["Send"]);
});

test("planner refuses a model answer that invents a page, keeps the rest", async () => {
  const ex = await explore({ browser, base: fixture.base });
  const answer = [GOOD, { ...GOOD, id: "ghost", steps: [{ do: "goto", path: "/ghost" }, { do: "expect_text", contains: "x" }] }];
  const out = await plan({ exploration: ex, ask: async () => answer });
  assert.deepEqual(out.valid.map((c) => c.id), ["quote-link"]);
  assert.equal(out.rejected[0].id, "ghost");
});

test("runner passes a good case and reports the failing step of a bad one", async () => {
  assert.equal((await runCase(browser, fixture.base, GOOD)).status, "pass");
  const bad = { ...GOOD, id: "bad", steps: [...GOOD.steps.slice(0, 2), { do: "expect_text", contains: "Pricing table" }] };
  const r = await runCase(browser, fixture.base, bad);
  assert.equal(r.status, "fail"); assert.equal(r.failedStep, 2);
  const inv = { id: "inv", title: "empty required field is invalid", steps: [{ do: "goto", path: "/contact" }, { do: "expect_invalid", by: { label: "Name" } }] };
  assert.equal((await runCase(browser, fixture.base, inv)).status, "pass");
  const notInv = { ...inv, id: "inv2", steps: [{ do: "goto", path: "/contact" }, { do: "fill", by: { label: "Name" }, value: "Ana" }, { do: "expect_invalid", by: { label: "Name" } }] };
  assert.equal((await runCase(browser, fixture.base, notInv)).status, "fail");
});

async function failOn(base, c) {
  const result = await runCase(browser, base, c);
  assert.equal(result.status, "fail", "the case must fail on the changed site");
  return result;
}

test("heal accepts a renamed control, and the rerun passes", async () => {
  const v = await serveVariant(`<h1>Roofs</h1><a class="cta" href="/contact">Request a quote</a>`);
  try {
    const result = await failOn(v.base, GOOD);
    const ask = async () => ({ decision: "locator_drift", by: { role: "link", name: "Request a quote" }, reason: "renamed" });
    const h = await healCase({ browser, base: v.base, c: GOOD, result, ask });
    assert.equal(h.healed, true); assert.equal(h.rerun.status, "pass");
    assert.deepEqual(h.before, { role: "link", name: "Get a quote" });
  } finally { v.server.close(); }
});

test("heal refuses when the control is gone (an app bug)", async () => {
  const v = await serveVariant(`<h1>Roofs</h1>`);
  try {
    const result = await failOn(v.base, GOOD);
    const h = await healCase({ browser, base: v.base, c: GOOD, result, ask: async () => ({ decision: "app_bug", reason: "the quote link is gone" }) });
    assert.equal(h.healed, false); assert.equal(h.decision, "app_bug");
  } finally { v.server.close(); }
});

test("heal refuses a proposal that matches two elements, a wrong kind of element, or a case that still fails", async () => {
  const v = await serveVariant(`<h1>Roofs</h1><a href="/contact">Quote A</a> <a href="/contact">Quote B</a> <div id="d">Quote</div> <a href="/">Back</a>`);
  try {
    const result = await failOn(v.base, GOOD);
    const two = await healCase({ browser, base: v.base, c: GOOD, result, ask: async () => ({ decision: "locator_drift", by: { role: "link", name: "Quote" }, reason: "x" }) });
    assert.equal(two.healed, false); assert.match(two.reason, /matches 2 elements/);
    const div = await healCase({ browser, base: v.base, c: GOOD, result, ask: async () => ({ decision: "locator_drift", by: { css: "#d" }, reason: "x" }) });
    assert.equal(div.healed, false); assert.match(div.reason, /cannot do what a click step needs/);
    const wrongTarget = await healCase({ browser, base: v.base, c: GOOD, result, ask: async () => ({ decision: "locator_drift", by: { role: "link", name: "Back" }, reason: "x" }) });
    assert.equal(wrongTarget.healed, false); assert.match(wrongTarget.reason, /still fails/);
    const bad = await healCase({ browser, base: v.base, c: GOOD, result, ask: async () => ({ decision: "locator_drift", by: { role: "link", text: "x" }, reason: "x" }) });
    assert.equal(bad.healed, false); assert.match(bad.reason, /malformed/);
  } finally { v.server.close(); }
});

test("an expectation failure is never sent to the model", async () => {
  const v = await serveVariant(`<h1>Roofs and more</h1><a class="cta" href="/contact">Get a quote</a>`);
  try {
    const c = { id: "h1", title: "heading text", steps: [{ do: "goto", path: "/" }, { do: "expect_text", by: { role: "heading", name: "Roofs and more" }, contains: "Roofs only" }] };
    const result = await failOn(v.base, c);
    const h = await healCase({ browser, base: v.base, c, result, ask: never });
    assert.equal(h.healed, false); assert.equal(h.decision, "not-asked");
    const url = { id: "u", title: "url", steps: [{ do: "goto", path: "/" }, { do: "click", by: { role: "link", name: "Get a quote" } }, { do: "expect_url", matches: "/pricing" }] };
    const r2 = await failOn(v.base, url);
    assert.equal((await healCase({ browser, base: v.base, c: url, result: r2, ask: never })).decision, "not-asked");
  } finally { v.server.close(); }
});
