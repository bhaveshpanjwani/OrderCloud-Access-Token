const statusEl = document.getElementById("status");
const emailEl = document.getElementById("email");
const tokenEl = document.getElementById("token");
const copyBtn = document.getElementById("copyBtn");
const allowBtn = document.getElementById("allowBtn");

let pendingOrigin = null;

const MESSAGES = {
  missing:
    "No OrderCloud session token found. Log in to this site, then try again.",
  wrong_site: "Open the website you want a token for, then click the extension.",
  no_sites:
    "No websites added yet. Open the website you want a token for and click the extension, or use Manage websites.",
  not_granted: "This website hasn't been added yet.",
  first_site: "Add this website to get its access token.",
  denied: "Access not granted.",
  no_tab: "Could not read the active tab. Open a site tab and try again.",
  invalid: "Token format is invalid.",
  decode: "Could not decode token payload.",
  noUsr: "Token decoded, but no email (usr) claim found.",
  copyFailed: "Copy failed.",
};

function setStatus(text, kind) {
  statusEl.textContent = text;
  statusEl.classList.remove("error", "ok");
  if (kind) {
    statusEl.classList.add(kind);
  }
}

function setTokenUi(token, enabled) {
  tokenEl.value = token || "";
  tokenEl.disabled = !enabled;
  copyBtn.disabled = !enabled;
  arrangeSections();
}

// Sections the user opened with "Show"; kept open while the popup is open.
const expandedByUser = new Set();

/** Collapse an empty section to its header line, with Show/Hide. */
function setCollapsible(section, collapsible, summary) {
  const toggle = section.querySelector(".toggle");
  const summaryEl = section.querySelector(".block-summary");
  const open = !collapsible || expandedByUser.has(section.id);
  section.classList.toggle("collapsed", !open);
  toggle.hidden = !collapsible;
  toggle.textContent = open ? "Hide" : "Show";
  summaryEl.textContent = collapsible && !open ? summary : "";
}

for (const section of document.querySelectorAll(".block")) {
  section.querySelector(".toggle").addEventListener("click", () => {
    if (section.classList.contains("collapsed")) {
      expandedByUser.add(section.id);
    } else {
      expandedByUser.delete(section.id);
    }
    arrangeSections();
  });
}

/**
 * Filled token on top, empty one below and collapsed to one line: the
 * impersonated token moves above the session token when it has a usable
 * token and the session token doesn't. With nothing filled, nothing collapses.
 */
function arrangeSections() {
  const session = document.getElementById("session");
  const imp = document.getElementById("imp");
  const impToken = document.getElementById("impToken");
  if (!session || !imp || !impToken) return;

  const sessionFilled = Boolean(tokenEl.value);
  const impFilled = !imp.hidden && Boolean(impToken.value) && !impToken.disabled;
  const impFirst = impFilled && !sessionFilled;

  const impIsFirst = Boolean(
    imp.compareDocumentPosition(session) & Node.DOCUMENT_POSITION_FOLLOWING
  );
  if (impFirst && !impIsFirst) {
    session.before(imp);
  } else if (!impFirst && impIsFirst) {
    session.after(imp);
  }

  const impExpired = !imp.hidden && Boolean(impToken.value) && impToken.disabled;
  setCollapsible(session, !sessionFilled && impFilled, "None on this tab");
  setCollapsible(imp, !impFilled && sessionFilled && impExpired, "Expired");
}

function base64UrlToJson(segment) {
  const padded = segment.replace(/-/g, "+").replace(/_/g, "/");
  const padLength = (4 - (padded.length % 4)) % 4;
  const base64 = padded + "=".repeat(padLength);
  const jsonText = atob(base64);
  return JSON.parse(jsonText);
}

function parseToken(token) {
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[1]) {
    return { ok: false, error: "invalid" };
  }

  try {
    const payload = base64UrlToJson(parts[1]);
    const email = typeof payload.usr === "string" ? payload.usr.trim() : "";
    if (!email) {
      return { ok: false, error: "noUsr", payload };
    }
    return { ok: true, email, payload };
  } catch {
    return { ok: false, error: "decode" };
  }
}

async function loadSession() {
  setStatus("Reading session…");
  allowBtn.hidden = true;
  pendingOrigin = null;
  emailEl.value = "";
  setTokenUi("", false);

  let response;
  try {
    response = await chrome.runtime.sendMessage({ type: "GET_ACCESS_TOKEN" });
  } catch (err) {
    setStatus(err?.message || "Could not reach background script.", "error");
    return;
  }

  if (response?.error === "not_granted") {
    pendingOrigin = response.origin;
    allowBtn.textContent = `Add ${response.host}`;
    allowBtn.hidden = false;
    setStatus(
      response.noSites ? MESSAGES.first_site : MESSAGES.not_granted,
      response.noSites ? "" : "error"
    );
    return;
  }

  if (response?.error === "wrong_site" && response.noSites) {
    setStatus(MESSAGES.no_sites);
    return;
  }

  if (!response?.ok) {
    const key = response?.error;
    const msg =
      MESSAGES[key] ||
      (typeof key === "string" && key.includes("host permissions")
        ? "Missing site permission. Remove and re-load the extension."
        : key) ||
      MESSAGES.missing;
    const where = response?.host ? ` (${response.host})` : "";
    setStatus(`${msg}${where}`, "error");
    return;
  }

  const token = response.token;
  const parsed = parseToken(token);

  if (!parsed.ok) {
    setTokenUi(token, true);
    setStatus(MESSAGES[parsed.error] || MESSAGES.decode, "error");
    if (parsed.error === "noUsr") {
      emailEl.value = "";
    }
    return;
  }

  emailEl.value = parsed.email;
  setTokenUi(token, true);
  const host = response.host ? ` (${response.host})` : "";
  const cookie = response.name ? ` Cookie: ${response.name}.` : "";
  if (response.matchesPage === false && response.domain) {
    // Same site, but the cookie belongs to a sibling subdomain.
    setStatus(
      `Session loaded from ${response.domain}, not this page's host${host}.${cookie}`,
      "ok"
    );
    return;
  }
  setStatus(`Session loaded${host}.${cookie}`, "ok");
}

copyBtn.addEventListener("click", async () => {
  const token = tokenEl.value;
  if (!token) {
    return;
  }

  try {
    await navigator.clipboard.writeText(token);
    const original = copyBtn.textContent;
    copyBtn.textContent = "Copied!";
    window.setTimeout(() => {
      copyBtn.textContent = original;
    }, 1500);
  } catch {
    setStatus(MESSAGES.copyFailed, "error");
  }
});

document.getElementById("manageBtn").addEventListener("click", () => {
  chrome.runtime.openOptionsPage();
});

allowBtn.addEventListener("click", async () => {
  if (!pendingOrigin) {
    return;
  }

  try {
    const granted = await chrome.permissions.request({
      origins: [pendingOrigin],
    });
    if (!granted) {
      setStatus(MESSAGES.denied, "error");
      return;
    }
    await Sites.add(pendingOrigin);
  } catch (err) {
    setStatus(err?.message || MESSAGES.denied, "error");
    return;
  }

  loadSession();
});

loadSession();

// --- Impersonated token (captured on the OrderCloud portal) ----------------
const IMPERSONATION_KEY = "impersonation";
const impEl = document.getElementById("imp");
const impStatusEl = document.getElementById("impStatus");
const impUserEl = document.getElementById("impUser");
const impTokenEl = document.getElementById("impToken");
const impCopyBtn = document.getElementById("impCopyBtn");
const impClearBtn = document.getElementById("impClearBtn");
const impBodyEl = document.getElementById("impBody");
const impAllowBtn = document.getElementById("impAllowBtn");
// Where the portal page runs: the manifest's content_scripts matches.
const PORTAL_ORIGINS = [
  ...new Set(
    (chrome.runtime.getManifest().content_scripts || []).flatMap(
      (c) => c.matches || []
    )
  ),
];
let impersonation = null;
let portalAllowed = true;
let impTimer = null;

function setImpStatus(text, kind) {
  impStatusEl.textContent = text;
  impStatusEl.classList.remove("error", "ok");
  if (kind) impStatusEl.classList.add(kind);
}

function impUser(token) {
  try {
    const payload = base64UrlToJson(token.split(".")[1] || "");
    const name = [payload.usr, payload.sub].find(
      (v) => typeof v === "string" && v.trim()
    );
    return name ? name.trim() : "";
  } catch {
    return "";
  }
}

function renderImpersonation() {
  impAllowBtn.hidden = portalAllowed;

  if (!impersonation?.token) {
    // Chrome's site access for the extension is off for the portal, so the
    // token can't be caught there: offer to turn it on.
    impEl.hidden = portalAllowed;
    impBodyEl.hidden = true;
    impTokenEl.value = "";
    arrangeSections();
    if (!portalAllowed) {
      setImpStatus(
        "Can't read impersonated tokens: the extension isn't allowed on the OrderCloud portal.",
        "error"
      );
    }
    return;
  }

  impEl.hidden = false;
  impBodyEl.hidden = false;
  impTokenEl.value = impersonation.token;
  impUserEl.value = impUser(impersonation.token);

  // Client ID is still captured (impersonation.clientId) but not shown for now.
  const details = [impersonation.coreApiUrl || ""]
    .filter(Boolean)
    .join(" · ");

  const left = impersonation.expiresAt ? impersonation.expiresAt - Date.now() : null;
  if (left !== null && left <= 0) {
    impCopyBtn.disabled = true;
    impTokenEl.disabled = true;
    setImpStatus(
      "Expired. Impersonate the user again in the OrderCloud portal.",
      "error"
    );
    arrangeSections();
    return;
  }

  impCopyBtn.disabled = false;
  impTokenEl.disabled = false;
  let when = "";
  if (left !== null) {
    const mins = Math.floor(left / 60000);
    const secs = Math.floor((left % 60000) / 1000);
    when = `Expires in ${mins}:${String(secs).padStart(2, "0")}`;
  }
  setImpStatus([when, details].filter(Boolean).join(" · "), "ok");
  arrangeSections();
}

async function loadImpersonation() {
  try {
    portalAllowed = await chrome.permissions.contains({
      origins: PORTAL_ORIGINS,
    });
  } catch {
    portalAllowed = true;
  }
  try {
    const { [IMPERSONATION_KEY]: value } = await chrome.storage.session.get(
      IMPERSONATION_KEY
    );
    impersonation = value || null;
  } catch {
    impersonation = null;
  }
  renderImpersonation();
  clearInterval(impTimer);
  if (impersonation?.expiresAt) {
    impTimer = setInterval(renderImpersonation, 1000);
  }
}

impCopyBtn.addEventListener("click", async () => {
  if (!impTokenEl.value) return;
  try {
    await navigator.clipboard.writeText(impTokenEl.value);
    const original = impCopyBtn.textContent;
    impCopyBtn.textContent = "Copied!";
    window.setTimeout(() => {
      impCopyBtn.textContent = original;
    }, 1500);
  } catch {
    setImpStatus(MESSAGES.copyFailed, "error");
  }
});

impAllowBtn.addEventListener("click", async () => {
  try {
    await chrome.permissions.request({ origins: PORTAL_ORIGINS });
  } catch {
    // ignore
  }
  loadImpersonation();
});

impClearBtn.addEventListener("click", async () => {
  await chrome.storage.session.remove(IMPERSONATION_KEY);
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "session" && changes[IMPERSONATION_KEY]) loadImpersonation();
});

loadImpersonation();
