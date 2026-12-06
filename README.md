<img src="public/brand/wordmark-light-1200.png" alt="relay" width="240">

A web proxy with tabs, built on [Scramjet](https://github.com/MercuryWorkshop/scramjet) and
[Ultraviolet](https://github.com/titaniumnetwork-dev/Ultraviolet).

## Run it

```bash
npm install
npm start
```

Then open http://localhost:8080 (set `PORT` to use another port). Service workers need
`localhost` or HTTPS, so deploy behind HTTPS on a host that supports WebSockets.

## How it works

- **Engines:** Scramjet (default) or Ultraviolet rewrite each site so it runs inside Relay.
  Both live in one service worker, `public/sw.js`.
- **Connection:** traffic goes over the [wisp](https://github.com/MercuryWorkshop/wisp-protocol)
  protocol to a configurable WebSocket path on this server (`WISP_PATH`, default
  `/api/sync/`), through epoxy or libcurl (both encrypt end to end, in the browser).
  By default both go through `public/transport/wrapped.mjs`, which splits traffic
  across two wisp sockets with per-socket random URLs and timing jitter.
- **Server:** `server.js` serves `public/` and the engine files from `node_modules`, and runs the wisp endpoint.
- **Page:** everything else is `public/index.html`: home, tabs, the ⌘K palette, devtools (Eruda)
  and the performance monitor.

Engine and connection are switchable in ⌘K → tune.

## Shortcuts

| Keys | Does |
| --- | --- |
| ⌘K / Ctrl+K | palette |
| / | focus the address |
| ⌥T / ⌥W | new tab / close tab |
| ⌥1–9 | go to tab (9 = last) |
| ⌥I | devtools |
| ⌥P | performance monitor |

## Ads

Ad slots are marked in `public/index.html` (`.ad-lg` on home, `.ad-sm` in the bar): replace those
divs with your ad network's tags.

## License

Relay's own code is [MIT](LICENSE). The packages it installs from npm aren't part of this repo and
keep their own licenses: Ultraviolet, epoxy-transport and libcurl-transport are AGPL-3.0, wisp-js is
LGPL-3.0, Scramjet and Eruda are MIT. AGPL means anyone running a modified copy of those as a public
service has to offer the source of the changes to its users.
