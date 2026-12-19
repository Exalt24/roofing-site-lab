// A tiny static file server for a built site folder (clean urls: /services/ serves /services/index.html) or for an in-memory page map.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".json": "application/json", ".svg": "image/svg+xml", ".webp": "image/webp", ".png": "image/png", ".jpg": "image/jpeg", ".woff2": "font/woff2" };

// source: a folder path, or an object { "/path": "<html>" }
// transform (folder mode only): (urlPath, html) => html, applied to every .html file on its way out, which is how break_check changes a site without copying it
export function serve(source, port = 0, transform = null) {
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, "http://x").pathname;
    if (typeof source === "object") {
      const key = u.length > 1 && u.endsWith("/") ? u.slice(0, -1) : u;
      if (source[key] !== undefined) { res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); res.end(source[key]); return; }
      res.writeHead(404); res.end("not found"); return;
    }
    let f = path.join(source, decodeURIComponent(u));
    if (!f.startsWith(source)) { res.writeHead(403); res.end(); return; }
    if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, "index.html");
    if (!fs.existsSync(f)) { res.writeHead(404, { "content-type": "text/html" }); res.end("not found"); return; }
    res.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream" });
    if (transform && path.extname(f) === ".html") { res.end(transform(u, fs.readFileSync(f, "utf8"))); return; }
    fs.createReadStream(f).pipe(res);
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` })));
}
