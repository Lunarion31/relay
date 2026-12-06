// One service worker at the site root runs both engines:
//   /scramjet/...  -> Scramjet
//   /service/...   -> Ultraviolet
// Both send traffic through the same bare-mux connection (epoxy or libcurl over wisp).
// Everything else (Relay's own page and files) goes straight to the network, so a broken
// engine can never stop Relay itself from loading.
importScripts("/uv/uv.bundle.js", "/uv/uv.config.js", "/uv/uv.sw.js");
importScripts("/scram/scramjet.all.js");

const uv = new UVServiceWorker();
const { ScramjetServiceWorker } = $scramjetLoadWorker();
const scramjet = new ScramjetServiceWorker();

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

const isScramjet = (url) => new URL(url).pathname.startsWith("/scramjet/");
const isUV = (url) => new URL(url).pathname.startsWith("/service/");
// Scramjet puts <script src="/scram/scramjet.wasm.wasm"> in every page and expects this worker to
// answer it with a script that loads its rewriter. Catch it by path, not by referrer: sites with
// an "origin" referrer policy (Hacker News, for one) send no path, and the raw binary then fails
// to run as JavaScript, which leaves the page without its rewriter.
// Only when it's loaded as a <script>: Relay's own page fetches the same file and needs the binary.
const isScramjetWasm = (req) => req.destination === "script" && new URL(req.url).pathname === "/scram/scramjet.wasm.wasm";

self.addEventListener("fetch", (event) => {
  const url = event.request.url;
  // Not ours to proxy: let the browser handle it normally.
  if (new URL(url).origin === location.origin && !isScramjet(url) && !isUV(url) && !isScramjetWasm(event.request) && !event.request.referrer.includes("/scramjet/") && !event.request.referrer.includes("/service/")) return;

  event.respondWith((async () => {
    try {
      if (uv.route(event)) return await uv.fetch(event);
      await scramjet.loadConfig();
      if (scramjet.route(event)) return await scramjet.fetch(event);
    } catch (err) {
      console.error("relay sw:", err);
      return new Response("Relay couldn't load this page: " + err, { status: 500, headers: { "content-type": "text/plain" } });
    }
    return fetch(event.request);
  })());
});
