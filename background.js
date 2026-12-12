importScripts("sites.js");

// Any cookie named "*.access_token" or "*.access-token" counts as a token.
// When several match, these names win, in this order.
const PREFERRED_COOKIE_NAMES = [
  "ordercloud.access_token",
  "ordercloud.access-token",
];
const COOKIE_NAME_RE = /^.+\.access[_-]token$/i;

function isTokenCookie(cookie) {
  return Boolean(cookie?.value) && COOKIE_NAME_RE.test(cookie.name || "");
}

/** Lower is better: preferred names first, then any other match. */
function nameRank(cookie) {
  const i = PREFERRED_COOKIE_NAMES.indexOf(cookie.name);
  return i === -1 ? PREFERRED_COOKIE_NAMES.length : i;
}
// Root domains of the sites the user added and still has access to.
let userRootDomains = [];

function normalizeHost(hostname) {
  return (hostname || "").replace(/^\./, "").toLowerCase();
}

function allRoots() {
  return userRootDomains;
}

/** The longest allowed root that covers this host, or null. */
function rootFor(hostname) {
  const host = normalizeHost(hostname);
  return (
    allRoots()
      .filter((root) => host === root || host.endsWith(`.${root}`))
      .sort((a, b) => b.length - a.length)[0] || null
  );
}

function isAllowedHost(hostname) {
  return rootFor(hostname) !== null;
}

/**
 * Save any website Chrome granted that isn't in the list yet. The popup
 * closes when Chrome shows its access prompt, so it can't save the site
 * itself; Chrome's granted access is the source of truth.
 */
async function saveGrantedSites() {
  const { origins = [] } = await chrome.permissions.getAll();
  const saved = new Set((await Sites.list()).map((s) => s.origin));
  for (const origin of origins) {
    if (Sites.isSiteOrigin(origin) && !saved.has(Sites.normalize(origin))) {
      await Sites.add(origin);
    }
  }
}

async function loadUserRootDomains() {
  try {
    await saveGrantedSites();
    userRootDomains = (await Sites.granted()).map((s) => Sites.root(s.origin));
  } catch {
    userRootDomains = [];
  }
}

function cookieAppliesToHost(cookie, pageHostname) {
  const cookieHost = normalizeHost(cookie.domain);
  const pageHost = normalizeHost(pageHostname);
  if (!cookieHost || !pageHost) return false;
  return pageHost === cookieHost || pageHost.endsWith(`.${cookieHost}`);
}

function getActiveTab() {
  return new Promise((resolve, reject) => {
    chrome.tabs.query({ active: true, lastFocusedWindow: true }, (tabs) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message || "tab_error"));
        return;
      }
      resolve(tabs?.[0] || null);
    });
  });
}

function cookiesGetAll(details) {
  return new Promise((resolve) => {
    chrome.cookies.getAll(details, (cookies) => {
      if (chrome.runtime.lastError) {
        resolve([]);
        return;
      }
      resolve(cookies || []);
    });
  });
}

/**
 * Prefer the most specific cookie that this page would actually send; else the
 * one closest to the site's root (example.com, then www.example.com).
 */
function pickCookie(cookies, pageHostname) {
  const candidates = (cookies || []).filter(
    (c) => isTokenCookie(c) && isAllowedHost(c.domain)
  );
  if (candidates.length === 0) return null;

  const forPage = candidates.filter((c) =>
    cookieAppliesToHost(c, pageHostname)
  );
  if (forPage.length > 0) {
    return forPage
      .slice()
      .sort(
        (a, b) =>
          nameRank(a) - nameRank(b) ||
          normalizeHost(b.domain).length - normalizeHost(a.domain).length
      )[0];
  }

  const rank = (cookie) => {
    const host = normalizeHost(cookie.domain);
    for (const root of allRoots()) {
      if (host === root) return 0;
      if (host === `www.${root}`) return 1;
    }
    return 2;
  };

  return candidates
    .slice()
    .sort((a, b) => nameRank(a) - nameRank(b) || rank(a) - rank(b))[0];
}

function tokenResult(cookie, pageHostname) {
  return {
    ok: true,
    token: cookie.value,
    name: cookie.name,
    domain: normalizeHost(cookie.domain),
    host: pageHostname,
    matchesPage: cookieAppliesToHost(cookie, pageHostname),
  };
}

async function resolveAccessToken() {
  await loadUserRootDomains();
  const tab = await getActiveTab();

  let parsed = null;
  try {
    parsed = tab?.url ? new URL(tab.url) : null;
  } catch {
    parsed = null;
  }

  if (!parsed || (parsed.protocol !== "https:" && parsed.protocol !== "http:")) {
    return { ok: false, error: "wrong_site", noSites: allRoots().length === 0 };
  }

  const pageHostname = parsed.hostname.toLowerCase();

  // A normal site the extension can't read yet: let the popup offer access.
  if (!isAllowedHost(pageHostname)) {
    return {
      ok: false,
      error: "not_granted",
      host: pageHostname,
      origin: Sites.originForHost(pageHostname),
      noSites: allRoots().length === 0,
    };
  }

  // 1) Cookies this page would send. Query over https so a site granted as
  // https://… still resolves when the tab is on http.
  // getAll can't filter by pattern, so fetch the page's cookies and filter.
  const pageUrl = `https://${pageHostname}/`;
  const forUrl = await cookiesGetAll({ url: pageUrl });
  const fromPage = pickCookie(forUrl, pageHostname);
  if (fromPage) {
    return tokenResult(fromPage, pageHostname);
  }

  // 2) Same site only: a token on another subdomain of this page's root
  // (e.g. a cookie on www.example.com while on shop.example.com).
  const root = rootFor(pageHostname);
  const sameSite = await cookiesGetAll({ domain: root });
  const fromSite = pickCookie(sameSite, pageHostname);
  if (fromSite) {
    return tokenResult(fromSite, pageHostname);
  }

  return { ok: false, error: "missing", host: pageHostname };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== "GET_ACCESS_TOKEN") {
    return false;
  }

  resolveAccessToken()
    .then((result) => sendResponse(result))
    .catch((err) => {
      sendResponse({
        ok: false,
        error: err?.message || "cookie_error",
      });
    });

  return true;
});

// --- Impersonation token from the OrderCloud portal -------------------------
// portal-bridge.js sends the response of the portal's
// GET /api/v2/marketplace/token?clientId=... call. Kept in
// chrome.storage.session: memory only, gone when Chrome closes.
// The portal page runs on ordercloud.sitecorecloud.io (opened from the
// Sitecore Cloud Portal) and calls portal.ordercloud.io/api/...; the older
// portal.ordercloud.io page is kept too. Taken from the manifest's
// content_scripts so there is one list.
const PORTAL_ORIGINS = (chrome.runtime.getManifest().content_scripts || [])
  .flatMap((c) => c.matches || [])
  .map((m) => m.replace(/\/\*$/, ""));
const PORTAL_API_ORIGIN = "https://portal.ordercloud.io";
const IMPERSONATION_KEY = "impersonation";
const JWT_RE = /^[\w-]+\.[\w-]+\.[\w-]*$/;

function clientIdFrom(url) {
  try {
    return new URL(url, PORTAL_API_ORIGIN).searchParams.get("clientId") || "";
  } catch {
    return "";
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== "SAVE_IMPERSONATION_TOKEN") {
    return false;
  }

  // Only from this extension's own script on the portal.
  let fromPortal = false;
  try {
    fromPortal =
      sender.id === chrome.runtime.id &&
      PORTAL_ORIGINS.includes(new URL(sender.url || "").origin);
  } catch {
    fromPortal = false;
  }
  const token = message.data?.access_token;
  if (!fromPortal || typeof token !== "string" || !JWT_RE.test(token)) {
    sendResponse({
      ok: false,
      reason: !fromPortal ? `not from the portal (${sender.url})` : "not a JWT",
    });
    return false;
  }

  const expiresIn = Number(message.data.expires_in) || 0;
  const now = Date.now();
  chrome.storage.session
    .set({
      [IMPERSONATION_KEY]: {
        token,
        clientId: clientIdFrom(message.url),
        coreApiUrl:
          typeof message.data.coreapi_url === "string"
            ? message.data.coreapi_url
            : "",
        capturedAt: now,
        expiresAt: expiresIn > 0 ? now + expiresIn * 1000 : 0,
      },
    })
    .then(() => sendResponse({ ok: true }))
    .catch((err) => sendResponse({ ok: false, reason: String(err) }));
  return true;
});

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  // Keep sites granted before the list was stored (earlier versions).
  await saveGrantedSites();

  // Ask the user which website they want a token for.
  if ((reason === "install" || reason === "update") &&
      (await Sites.list()).length === 0) {
    chrome.runtime.openOptionsPage();
  }
});

// Access granted (popup "Add", options page, or chrome://extensions): save it.
chrome.permissions.onAdded.addListener(({ origins = [] }) => {
  for (const origin of origins) {
    if (Sites.isSiteOrigin(origin)) Sites.add(origin);
  }
});

// Access revoked from chrome://extensions: forget the site too.
chrome.permissions.onRemoved.addListener(({ origins = [] }) => {
  if (origins.length > 0) Sites.remove(origins);
});
