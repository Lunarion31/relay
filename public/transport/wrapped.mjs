// Wrapped transport for BareMux (Layer 2 frame camouflage).
//
// This sits between BareMux and a base transport (epoxy or libcurl) and
// changes what a passive observer sees, without changing what the
// proxied sites see:
//
//   - Split traffic: it holds `split` base transport instances (default 2),
//     each with its own wisp WebSocket, and round-robins requests and
//     WebSocket connects between them. One tab no longer means one
//     long-lived binary WebSocket carrying everything.
//   - Per-instance URL: each instance gets its own random query,
//     `?s=<8 hex>`, on the wisp URL. The server ignores the query
//     (it routes on the pathname only), so this breaks exact URL
//     matching and makes each session's socket URL unique.
//   - Jitter: each HTTP request is delayed by a random 0 to `jitterMs`
//     milliseconds, and each WebSocket send by a random 0 to about
//     half that. This breaks simple timing correlation.
//
// What it does NOT do: it cannot pad or fragment wisp frames. The
// frames are built inside the base transport / wisp-js, below this
// layer. True frame padding needs a fork of wisp-js (Layer 3).
//
// Usage (from frame.html, via BareMux):
//   await conn.setTransport("/transport/wrapped.mjs", [{
//     base: "/epoxy/index.mjs", wisp: wispUrl, split: 2, jitterMs: 25,
//   }]);
// For libcurl, pass `websocket` instead of `wisp`:
//   await conn.setTransport("/transport/wrapped.mjs", [{
//     base: "/libcurl/index.mjs", websocket: wispUrl, split: 2,
//   }]);

function randomHex(bytes = 4) {
  const buf = new Uint8Array(bytes);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    crypto.getRandomValues(buf);
  } else {
    for (let i = 0; i < buf.length; i++) buf[i] = Math.floor(Math.random() * 256);
  }
  return [...buf].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function withRandomQuery(url) {
  const sep = url.includes("?") ? "&" : "?";
  return url + sep + "s=" + randomHex(4);
}

function jitteredDelay(maxMs) {
  if (!maxMs || maxMs <= 0) return Promise.resolve();
  return new Promise((res) => setTimeout(res, Math.random() * maxMs));
}

export default class WrappedTransport {
  constructor(options = {}) {
    this.options = options;
    this.basePath = options.base;
    this.baseUrl = options.wisp || options.websocket || "";
    this.urlKey = options.wisp ? "wisp" : "websocket";
    this.split = Math.max(1, options.split || 2);
    this.jitterMs = options.jitterMs ?? 25;
    this.instances = [];
    this.next = 0;
    this.ready = false;
    this._initPromise = null;
  }

  async init() {
    if (this._initPromise) return this._initPromise;
    this._initPromise = (async () => {
      if (!this.basePath) throw new Error("wrapped transport: no base transport path");
      if (!this.baseUrl) throw new Error("wrapped transport: no wisp URL");
      const mod = await import(this.basePath);
      const Base = mod.default;
      if (typeof Base !== "function") throw new Error("wrapped transport: base transport has no default export");
      for (let i = 0; i < this.split; i++) {
        const args = { [this.urlKey]: withRandomQuery(this.baseUrl) };
        const inst = new Base(args);
        if (typeof inst.init === "function") await inst.init();
        this.instances.push(inst);
      }
      this.ready = true;
    })();
    return this._initPromise;
  }

  pick() {
    if (!this.instances.length) throw new Error("wrapped transport: not ready");
    const inst = this.instances[this.next % this.instances.length];
    this.next += 1;
    return inst;
  }

  async request(remote, method, body, headers, signal) {
    if (!this.ready) await this.init();
    await jitteredDelay(this.jitterMs);
    if (signal?.aborted) throw new DOMException("aborted", "AbortError");
    return this.pick().request(remote, method, body, headers, signal);
  }

  connect(url, protocols, requestHeaders, onopen, onmessage, onclose, onerror) {
    const inst = this.pick();
    const [send, close] = inst.connect(
      url, protocols, requestHeaders, onopen, onmessage, onclose, onerror
    );
    const maxSendJitter = Math.floor(this.jitterMs / 2);
    const jitteredSend = (data) => {
      if (!maxSendJitter) return send(data);
      setTimeout(() => { try { send(data); } catch {} }, Math.random() * maxSendJitter);
    };
    return [jitteredSend, close];
  }

  meta() {
    try {
      return this.instances[0]?.meta?.() || {};
    } catch {
      return {};
    }
  }
}
