// Step 1 of the QA agent: crawl a running site with Playwright and write down what is on every page it can reach.
// No model is involved here. The facts are read from the page, so the planner can only reason about things that exist.
import { normPath } from "./lib.mjs";

export async function explorePage(page, base, p) {
  const res = await page.goto(new URL(p, base).href, { waitUntil: "domcontentloaded", timeout: 15000 });
  const consoleErrors = [];
  const facts = await page.evaluate(() => {
    const txt = (el) => (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim();
    const labelFor = (el) => {
      if (el.labels && el.labels[0]) return txt(el.labels[0]);
      return el.getAttribute("aria-label") || el.getAttribute("placeholder") || "";
    };
    const forms = [...document.forms].map((f) => ({
      action: f.getAttribute("action") || "",
      method: (f.getAttribute("method") || "get").toLowerCase(),
      fields: [...f.elements].filter((e) => ["INPUT", "SELECT", "TEXTAREA"].includes(e.tagName) && e.type !== "hidden").map((e) => ({
        tag: e.tagName.toLowerCase(), type: e.type || "", name: e.name || "", label: labelFor(e), required: !!e.required, pattern: e.getAttribute("pattern") || "",
      })),
      submit: [...f.querySelectorAll("button, input[type=submit]")].map((b) => txt(b) || b.value || "").filter(Boolean),
    }));
    const links = [...document.querySelectorAll("a[href]")].map((a) => ({ text: txt(a).slice(0, 80), href: a.getAttribute("href") }));
    return {
      title: document.title,
      h1: [...document.querySelectorAll("h1")].map(txt),
      h2: [...document.querySelectorAll("h2")].map(txt).slice(0, 8),
      landmarks: ["header", "nav", "main", "footer"].filter((t) => document.querySelector(t)),
      forms,
      links,
      buttons: [...document.querySelectorAll("button")].map(txt).filter(Boolean).slice(0, 12),
      imagesWithoutAlt: [...document.images].filter((i) => !i.hasAttribute("alt")).length,
      images: document.images.length,
      lang: document.documentElement.lang || "",
      metaDescription: (document.querySelector("meta[name=description]") || {}).content || "",
    };
  });
  return { path: normPath(p), status: res ? res.status() : 0, ...facts, consoleErrors };
}

export async function explore({ browser, base, maxPages = 25, start = "/" }) {
  const origin = new URL(base).origin;
  const queue = [normPath(start)];
  const seen = new Set();
  const pages = [];
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text().slice(0, 200)); });
  page.on("requestfailed", (r) => errors.push(`request failed: ${r.url().slice(0, 120)}`));
  while (queue.length && pages.length < maxPages) {
    const p = queue.shift();
    if (seen.has(p)) continue;
    seen.add(p);
    errors.length = 0;
    let facts;
    try { facts = await explorePage(page, base, p); }
    catch (e) { pages.push({ path: p, status: 0, error: String(e.message).split("\n")[0] }); continue; }
    facts.consoleErrors = [...errors];
    pages.push(facts);
    for (const l of facts.links) {
      let u;
      try { u = new URL(l.href, new URL(p, base)); } catch { continue; }
      if (u.origin !== origin || !/^https?:$/.test(u.protocol)) continue;
      if (/\.(png|jpe?g|webp|svg|gif|mp4|webm|pdf|xml|txt|json|js|css|ico)$/i.test(u.pathname)) continue;
      const np = normPath(u.pathname);
      if (!seen.has(np) && !queue.includes(np)) queue.push(np);
    }
  }
  await ctx.close();
  return { base, pages };
}
