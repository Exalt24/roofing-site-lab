// Offline tests for the case ordering. The model is a stand-in function. Run: node --test "tools/qa-agent/tests/*.test.mjs"
import test from "node:test";
import assert from "node:assert/strict";
import { changedPages, score, prioritize } from "../prioritize.mjs";

const goto = (id, path) => ({ id, title: id, steps: [{ do: "goto", path }] });
const CASES = [goto("home", "/"), goto("about", "/about"), goto("contact", "/contact")];

test("a changed and a removed page are both reported", () => {
  const before = { pages: [{ path: "/", h1: "A" }, { path: "/old", h1: "x" }] };
  const after = { pages: [{ path: "/", h1: "B" }] };
  assert.deepEqual(changedPages(before, after), ["/", "/old"]);
});

test("a case on a changed page runs before one that only failed last time, which runs before the rest", () => {
  const order = score({ cases: CASES, results: [{ id: "about", status: "fail" }], changed: ["/contact/"] });
  assert.deepEqual(order.map((o) => o.id), ["contact", "about", "home"]);
});

test("a complete reordering from the model is used", async () => {
  const ask = async () => ({ order: [{ id: "about", reason: "r" }, { id: "home" }, { id: "contact" }] });
  const out = await prioritize({ cases: CASES, results: [], changed: [], ask });
  assert.equal(out.by, "model");
  assert.deepEqual(out.order.map((o) => o.id), ["about", "home", "contact"]);
});

test("an order that drops, repeats or invents a case is refused", async () => {
  for (const ids of [["home", "about"], ["home", "home", "about"], ["home", "about", "made-up"]]) {
    const out = await prioritize({ cases: CASES, results: [], changed: ["/about"], ask: async () => ({ order: ids.map((id) => ({ id })) }) });
    assert.equal(out.by, "measured", ids.join());
    assert.equal(out.order[0].id, "about");
  }
});
