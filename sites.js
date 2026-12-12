// The websites the user added, shared by background.js, popup.js and options.js.
// Each entry is the origin pattern the user granted, e.g.
// "*://*.example.com/*", kept in chrome.storage.local under "sites".
//
// Patterns use "*://" (http and https): Chrome only returns a cookie to an
// extension with access to the cookie's own scheme, and a cookie without the
// Secure flag counts as http, so https-only access hides it.
const SITES_KEY = "sites";

const Sites = {
  /** "https://x/*" or "http://x/*" -> "*://x/*" */
  normalize(origin) {
    return String(origin || "").replace(/^(https?|\*):\/\//, "*://");
  },

  /**
   * A web origin pattern for one website the user added: not "<all_urls>",
   * and not the portal access the manifest's content scripts come with.
   */
  isSiteOrigin(origin) {
    if (!/^(https?|\*):\/\/[^/]+\/\*$/.test(origin || "")) return false;
    if (/^[^:]+:\/\/\*\//.test(origin)) return false;
    const builtIn = (chrome.runtime.getManifest().content_scripts || [])
      .flatMap((c) => c.matches || [])
      .map(Sites.normalize);
    return !builtIn.includes(Sites.normalize(origin));
  },

  /** All saved sites: [{ origin, addedAt }]. Older https-only entries are upgraded. */
  async list() {
    const { [SITES_KEY]: sites } = await chrome.storage.local.get(SITES_KEY);
    if (!Array.isArray(sites)) return [];
    const seen = new Set();
    return sites
      .map((s) => ({ ...s, origin: Sites.normalize(s.origin) }))
      .filter((s) => !seen.has(s.origin) && seen.add(s.origin));
  },

  async add(origin) {
    origin = Sites.normalize(origin);
    const sites = await Sites.list();
    if (sites.some((s) => s.origin === origin)) return;
    sites.push({ origin, addedAt: Date.now() });
    await chrome.storage.local.set({ [SITES_KEY]: sites });
  },

  async remove(origins) {
    const drop = new Set([].concat(origins).map(Sites.normalize));
    const sites = (await Sites.list()).filter((s) => !drop.has(s.origin));
    await chrome.storage.local.set({ [SITES_KEY]: sites });
  },

  /** Every scheme form of a saved origin, for removing access. */
  variants(origin) {
    const rest = Sites.normalize(origin).slice("*://".length);
    return ["*://", "https://", "http://"].map((scheme) => scheme + rest);
  },

  /** Saved sites the extension can still read (access not revoked). */
  async granted() {
    const sites = await Sites.list();
    const checks = await Promise.all(
      sites.map((s) =>
        chrome.permissions.contains({ origins: [s.origin] }).catch(() => false)
      )
    );
    return sites.filter((_, i) => checks[i]);
  },

  /** "*://*.example.com/*" -> "*.example.com" */
  label(origin) {
    return origin.replace(/^[^:]+:\/\//, "").replace(/\/\*$/, "");
  },

  /** "*://*.example.com/*" -> "example.com" */
  root(origin) {
    return Sites.label(origin).replace(/^\*\./, "");
  },

  /**
   * Origin to request for a host. With subdomains, "www.example.com" ->
   * "*://*.example.com/*"; IPs and single-label hosts stay exact.
   */
  originForHost(hostname, includeSubdomains = true) {
    const host = (hostname || "").replace(/^\./, "").toLowerCase();
    const isIp = /^[\d.]+$/.test(host) || host.includes(":");
    if (!includeSubdomains || isIp || !host.includes(".")) {
      return `*://${host}/*`;
    }
    const base = host.startsWith("www.") ? host.slice(4) : host;
    return `*://*.${base}/*`;
  },
};
