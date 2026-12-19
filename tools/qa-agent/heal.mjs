// Step 4: maintenance. When a case fails on a locator step, ask the model whether the element moved (locator drift) or is
// gone (an app bug). A heal is accepted only when every check below holds, and every accepted heal is listed for a person
// to review. An assertion about text, a url or a count is never healed: a changed expectation is a bug until a person says so.
import { LOCATOR_STEPS, describeBy, locatorFrom, runCase, runStep } from "./lib.mjs";
import { checkBy } from "./lib.mjs";

const KIND = {
  click: (t, type, role) => t === "a" || t === "button" || role === "button" || role === "link" || (t === "input" && ["submit", "button"].includes(type)),
  fill: (t) => ["input", "textarea", "select"].includes(t),
};

export function healPrompt(c, stepIndex, error, candidates) {
  return `A browser test failed because it could not find an element. Decide whether the element moved or is gone.
Test: ${c.title}
Failing step (number ${stepIndex + 1}): ${JSON.stringify(c.steps[stepIndex])}
Error: ${error}
Elements on the page now (JSON): ${JSON.stringify(candidates)}

Answer with one JSON object only:
 {"decision":"locator_drift","by":{...exactly one of role+name, label, text, css, testid...},"reason":"..."} when one of the listed elements is clearly the same control the step meant, only renamed or moved;
 {"decision":"app_bug","reason":"..."} when no listed element is that control, so the page lost it.
When unsure, answer app_bug.`;
}

async function candidatesAt(page) {
  return page.evaluate(() => {
    const txt = (el) => (el.innerText || el.value || "").replace(/\s+/g, " ").trim().slice(0, 80);
    const vis = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    return [...document.querySelectorAll("a[href], button, input, select, textarea, [role=button]")].filter(vis).slice(0, 60).map((el) => ({
      tag: el.tagName.toLowerCase(), type: el.type || "", role: el.getAttribute("role") || "", text: txt(el),
      label: (el.labels && el.labels[0] ? el.labels[0].innerText.trim() : "") || el.getAttribute("aria-label") || el.getAttribute("placeholder") || "",
      name: el.getAttribute("name") || "", href: el.getAttribute("href") || "",
    }));
  });
}

// result: the failing result from runCase. Returns { healed, decision, reason, by?, refusal?, rerun? }.
export async function healCase({ browser, base, c, result, ask }) {
  const i = result.failedStep;
  const step = c.steps[i];
  if (!LOCATOR_STEPS.includes(step.do)) return { healed: false, decision: "not-asked", reason: `a ${step.do} failure is never healed: a changed expectation is a bug until a person says otherwise` };
  if (!/waiting for|locator|not found|strict mode|Timeout/i.test(result.error || "")) return { healed: false, decision: "not-asked", reason: "the failure is not a missing element" };
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  try {
    for (let k = 0; k < i; k++) await runStep(page, base, c.steps[k]);
    const candidates = await candidatesAt(page);
    const verdict = await ask(healPrompt(c, i, result.error, candidates));
    if (!verdict || verdict.decision !== "locator_drift") return { healed: false, decision: (verdict && verdict.decision) || "none", reason: (verdict && verdict.reason) || "no decision" };
    const problems = checkBy(verdict.by);
    if (problems.length) return { healed: false, decision: "refused", reason: `the proposed locator is malformed: ${problems.join("; ")}` };
    const n = await locatorFrom(page, verdict.by).count();
    if (n !== 1) return { healed: false, decision: "refused", reason: `the proposed locator ${describeBy(verdict.by)} matches ${n} elements, a heal needs exactly one` };
    const info = await locatorFrom(page, verdict.by).evaluate((el) => ({ tag: el.tagName.toLowerCase(), type: el.type || "", role: el.getAttribute("role") || "" }));
    const okKind = KIND[step.do];
    if (okKind && !okKind(info.tag, info.type, info.role)) return { healed: false, decision: "refused", reason: `the proposed element is a ${info.tag}, which cannot do what a ${step.do} step needs` };
    const healed = { ...c, steps: c.steps.map((s, k) => (k === i ? { ...s, by: verdict.by } : s)) };
    const rerun = await runCase(browser, base, healed);
    if (rerun.status !== "pass") return { healed: false, decision: "refused", reason: `the healed case still fails: ${rerun.error}`, rerun };
    return { healed: true, decision: "locator_drift", reason: verdict.reason || "", before: step.by, by: verdict.by, healedCase: healed, rerun };
  } finally {
    await ctx.close();
  }
}
