// Step 2: ask a language model for test cases about the pages the explorer found, in the small JSON grammar, then
// validate every case before it can run. A case the validator refuses is written to rejected.json with the reasons.
import { validateCases } from "./lib.mjs";

export function planPrompt(exploration, maxCases) {
  const pages = exploration.pages.filter((p) => p.status && p.status < 400).map((p) => ({
    path: p.path, title: p.title, h1: p.h1, h2: p.h2, landmarks: p.landmarks, forms: p.forms, buttons: p.buttons,
    internalLinks: [...new Map(p.links.filter((l) => l.href.startsWith("/")).map((l) => [l.href, l])).values()].slice(0, 14),
    telOrMailLinks: p.links.filter((l) => /^(tel|mailto):/.test(l.href)),
    imagesWithoutAlt: p.imagesWithoutAlt, lang: p.lang, metaDescription: p.metaDescription ? "present" : "missing",
  }));
  return `You are a QA engineer writing regression tests for a website you have just explored with a browser. The facts below were read from the live pages. Write at most ${maxCases} test cases that a person would care about before a release: navigation between pages, the contact form and its required fields, the click to call link, headings and landmarks, anything that looks like a way a visitor could be stopped.

Answer with a JSON array only, no prose. Each case is {"id": "kebab-case-id", "title": "...", "why": "one sentence on the risk it covers", "steps": [...]}.
A step is one of these objects and nothing else:
  {"do":"goto","path":"/contact"}                                   (the path must be one of the pages listed below)
  {"do":"fill","by":BY,"value":"text"}
  {"do":"click","by":BY}
  {"do":"expect_visible","by":BY}
  {"do":"expect_text","by":BY,"contains":"text"}                    ("by" is optional, left out it reads the whole page)
  {"do":"expect_url","matches":"/projects"}
  {"do":"expect_count_at_least","by":BY,"n":3}
  {"do":"expect_attr","by":BY,"attr":"href","contains":"tel:"}
  {"do":"expect_invalid","by":BY}                                   (the browser flags the field invalid, for a required field left empty)
BY is exactly one of {"role":"link","name":"Contact"}, {"label":"Name"}, {"text":"Get a quote"}, {"css":"form button"}, {"testid":"x"}.
Rules: a locator must match exactly one element on its page (several links can share words, so give the full accessible name, and prefer role plus name). The first step of every case is a goto. Every case ends with at least one expect step. Use only text, labels and links that appear in the facts. At most 10 steps per case. Never invent a page.

FACTS (JSON):
${JSON.stringify({ base: exploration.base, pages })}`;
}

export async function plan({ exploration, ask, maxCases = 12 }) {
  const known = exploration.pages.filter((p) => p.status && p.status < 400).map((p) => p.path);
  const answer = await ask(planPrompt(exploration, maxCases));
  const { valid, rejected } = validateCases(answer, known);
  return { valid, rejected, asked: Array.isArray(answer) ? answer.length : 0 };
}
