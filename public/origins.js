// Which origin shows Relay's interface (the "shell") and which one runs proxied sites (the "proxy").
//
// They're kept apart so that ad scripts on the interface can't reach proxied sites: a script can
// read everything on its own origin (cookies, storage, other frames), and proxied sites' logins
// live in the proxy origin's storage. The proxy origin shows only frame.html and the sites in it.
//
//   godlovesfags.org            -> shell godlovesfags.org,  proxy go.godlovesfags.org
//   www.godlovesfags.org        -> shell (itself),          proxy go.godlovesfags.org
//   go.godlovesfags.org         -> it's the proxy; shell is godlovesfags.org
//   localhost:8080 (dev)        -> shell localhost:8080,    proxy 127.0.0.1:8080
//   *.vercel.app, IP addresses  -> one origin for both: no split (and no interface ads that need it)
//
// The shell also checks that the proxy origin answers before using it (index.html), and falls
// back to one origin if it doesn't, so a missing DNS record never breaks Relay.
(() => {
  const { protocol, hostname, port, origin } = location;
  const p = port ? ":" + port : "";
  const at = (host) => protocol + "//" + host + p;
  let shell, proxy, shells;
  if (hostname === "localhost" || hostname === "127.0.0.1") {
    shell = at("localhost");
    proxy = at("127.0.0.1");
    shells = [shell];
  } else if (/^[\d.]+$|^\[|\.vercel\.app$/.test(hostname) || !hostname.includes(".")) {
    shell = proxy = origin;
    shells = [shell];
  } else {
    const base = hostname.replace(/^(go|www)\./, "");
    proxy = at("go." + base);
    shell = hostname.startsWith("go.") ? at(base) : origin;
    shells = [at(base), at("www." + base)];
  }
  self.RELAY_ORIGINS = { shell, proxy, shells, split: shell !== proxy };
})();
