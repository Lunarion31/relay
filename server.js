// Relay server. The proxying itself happens in the visitor's browser: a service worker
// (Ultraviolet) rewrites every request and script, and sends traffic through this server's
// /wisp/ WebSocket endpoint, which opens the real connections to websites.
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

const server = http.createServer((req, res) => {
  const { pathname } = new URL(req.url, "http://x");
  const file = resolveFile(pathname);
  if (!file) {
    res.writeHead(404, { "content-type": "text/plain" });
    return res.end("Not found");
  }
  res.writeHead(200, {
    "content-type": TYPES[path.extname(file)] || "application/octet-stream",
    "cache-control": "no-cache",
  });
  fs.createReadStream(file).pipe(res);
});

server.on("upgrade", (req, socket, head) => {
  if (req.url.startsWith("/wisp/")) wisp.routeRequest(req, socket, head);
  else socket.destroy();
});

server.listen(PORT, () => console.log(`Relay running at http://localhost:${PORT}`));
