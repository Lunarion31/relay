// Relay server. The proxying itself happens in the visitor's browser: a service worker
// (Ultraviolet) rewrites every request and script, and sends traffic through this server's
// WebSocket endpoint, which opens the real connections to websites.
// This file serves the static files and that endpoint.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { server as wisp, logging as wispLog } from "@mercuryworkshop/wisp-js/server";

// wisp logs visitors' IP addresses and the sites they open (at its info level, and in warnings
// about failed connections). Hosts keep console output, so that would be a browsing history, and
// the privacy policy (public/privacy.html, section 3) says Relay keeps none. Keep wisp silent.
wispLog.set_level(wispLog.NONE);

const require = createRequire(import.meta.url);
const { uvPath } = require("@titaniumnetwork-dev/ultraviolet");
const { baremuxPath } = require("@mercuryworkshop/bare-mux/node");
const { scramjetPath } = require("@mercuryworkshop/scramjet/path");
const { epoxyPath } = require("@mercuryworkshop/epoxy-transport");
const { libcurlPath } = require("@mercuryworkshop/libcurl-transport");

const PORT = process.env.PORT || 8080;
const PUB = path.join(path.dirname(fileURLToPath(import.meta.url)), "public");

// Layer 1 endpoint camouflage: the wisp WebSocket does not live at the well-known
// /wisp/ path. It lives at WISP_PATH, which looks like a normal API endpoint.
// Change it with the WISP_PATH env var, and change WISP_PATH in public/frame.html
// to match — the client has no way to learn it from the server.
const WISP_PATH = (() => {
  let p = process.env.WISP_PATH || "/api/sync/";
  if (!p.startsWith("/")) p = "/" + p;
  if (!p.endsWith("/")) p += "/";
  return p;
})();
const WISP_PATH_NO_SLASH = WISP_PATH.slice(0, -1);

// Safety limits on outgoing connections: web ports only, TCP only, no private or
// loopback addresses (the library's default), and a cap per visitor.
Object.assign(wisp.options, {
  port_whitelist: [80, 443],
  allow_udp_streams: false,
  allow_private_ips: false,
  allow_loopback_ips: false,
  stream_limit_per_host: 200,
});

// URL prefix -> folder. Our public/uv/ overrides the engine's stock uv.config.js.
const MOUNTS = [
  ["/uv/uv.config.js", path.join(PUB, "uv", "uv.config.js")],
  ["/uv/", uvPath],
  ["/baremux/", baremuxPath],
  ["/epoxy/", epoxyPath],
  ["/libcurl/", libcurlPath],
  ["/scram/", scramjetPath],
  ["/eruda/", path.join(path.dirname(fileURLToPath(import.meta.url)), "node_modules/eruda")], // in-page devtools
  ["/", PUB],
];
const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript",
  ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm",
  ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".map": "application/json",
};

function resolveFile(urlPath) {
  for (const [prefix, dir] of MOUNTS) {
    if (!urlPath.startsWith(prefix)) continue;
    if (!prefix.endsWith("/")) return urlPath === prefix ? dir : null; // single-file mount
    const rel = decodeURIComponent(urlPath.slice(prefix.length)) || "index.html";
    const file = path.join(dir, rel);
    if (!file.startsWith(dir + path.sep)) return null; // block ../ escapes
    if (fs.existsSync(file) && fs.statSync(file).isFile()) return file;
  }
  return null;
}

// Relay's interface (the "shell") and proxied sites (the "proxy") run on separate origins: see
// public/origins.js. On go.<domain>, the proxy, the interface's address goes back to <domain>.
const hostOf = (req) => String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim().toLowerCase();
const protoOf = (req) => (String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim() || "http");
// Who may put frame.html (a proxied tab) inside their page: only Relay's interface.
function frameAncestors(req) {
  const host = hostOf(req);
  const name = host.replace(/:\d+$/, "");
  if (name === "localhost" || name === "127.0.0.1") return "'self' http://localhost:* http://127.0.0.1:*";
  if (!host.startsWith("go.")) return "'self'";
  const base = host.slice(3), proto = protoOf(req);
  return `'self' ${proto}://${base} ${proto}://www.${base}`;
}

async function serveGameCatalog(res) {
  try {
    const response = await fetch("https://zft.bistro-cafe.org/api/g/", {
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error("Catalog unavailable");
    const games = await response.json();
    if (!Array.isArray(games)) throw new Error("Invalid catalog");
    res.writeHead(200, { "content-type": "application/json", "cache-control": "public, max-age=300" });
    res.end(JSON.stringify(games));
  } catch {
    res.writeHead(502, { "content-type": "text/plain", "cache-control": "no-store" });
    res.end("Game catalog unavailable");
  }
}

const server = http.createServer((req, res) => {
  const { pathname } = new URL(req.url, "http://x");
  const host = hostOf(req);
  if (pathname === "/api/games" && req.method === "GET") return serveGameCatalog(res);
  // A plain GET to the WebSocket path is not a proxy request. Answer like a normal
  // WebSocket endpoint would, instead of 404ing a path that only upgrades.
  if (pathname === WISP_PATH || pathname === WISP_PATH_NO_SLASH) {
    res.writeHead(426, { "content-type": "text/plain", "upgrade": "websocket", "connection": "Upgrade" });
    return res.end("Upgrade Required");
  }
  if (host.startsWith("go.") && (pathname === "/" || pathname === "/index.html")) {
    res.writeHead(302, { location: protoOf(req) + "://" + host.slice(3) + "/" });
    return res.end();
  }
  const file = resolveFile(pathname);
  if (!file) {
    res.writeHead(404, { "content-type": "text/plain" });
    return res.end("Not found");
  }
  const headers = {
    "content-type": TYPES[path.extname(file)] || "application/octet-stream",
    "cache-control": "no-cache",
  };
  // The interface checks that the proxy origin answers by reading this file from it.
  if (pathname === "/origins.js") headers["access-control-allow-origin"] = "*";
  if (pathname === "/frame.html") headers["content-security-policy"] = "frame-ancestors " + frameAncestors(req);
  res.writeHead(200, headers);
  fs.createReadStream(file).pipe(res);
});

server.on("upgrade", (req, socket, head) => {
  const pathname = new URL(req.url, "http://x").pathname;
  if (pathname === WISP_PATH || pathname === WISP_PATH_NO_SLASH || pathname.startsWith(WISP_PATH)) {
    wisp.routeRequest(req, socket, head);
    return;
  }
  // Not our endpoint. Answer with a normal HTTP error instead of dropping the
  // socket, which is a fingerprintable tell for active probing.
  try {
    socket.write("HTTP/1.1 404 Not Found\r\nContent-Type: text/plain\r\nContent-Length: 9\r\nConnection: close\r\n\r\nNot found");
  } catch {}
  socket.end();
});

server.listen(PORT, () => console.log(`Relay running at http://localhost:${PORT}`));
