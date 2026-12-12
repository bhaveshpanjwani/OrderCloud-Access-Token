const formEl = document.getElementById("addForm");
const inputEl = document.getElementById("siteInput");
const subdomainsEl = document.getElementById("subdomains");
const statusEl = document.getElementById("status");
const listEl = document.getElementById("siteList");
const emptyEl = document.getElementById("empty");

const HOST_RE = /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

function setStatus(text, kind) {
  statusEl.textContent = text;
  statusEl.classList.remove("error", "ok");
  if (kind) {
    statusEl.classList.add(kind);
  }
}

/** Accepts "example.com", "https://www.example.com/path", "*.example.com". */
function parseHost(raw) {
  let value = (raw || "").trim().toLowerCase();
  if (!value) return null;

  let wildcard = false;
  if (value.startsWith("*.")) {
    wildcard = true;
    value = value.slice(2);
  }

  try {
    const url = new URL(value.includes("://") ? value : `https://${value}`);
    value = url.hostname;
  } catch {
    return null;
  }

  return HOST_RE.test(value) ? { host: value, wildcard } : null;
}

async function renderList() {
  const sites = (await Sites.list())
    .slice()
    .sort((a, b) => Sites.label(a.origin).localeCompare(Sites.label(b.origin)));
  const granted = new Set((await Sites.granted()).map((s) => s.origin));

  listEl.replaceChildren();
  emptyEl.hidden = sites.length > 0;

  for (const { origin } of sites) {
    const li = document.createElement("li");
    const name = document.createElement("span");
    name.textContent = Sites.label(origin);

    const actions = document.createElement("span");
    actions.className = "site-actions";

    if (!granted.has(origin)) {
      // Saved, but Chrome no longer lets the extension read it.
      const grantBtn = document.createElement("button");
      grantBtn.type = "button";
      grantBtn.className = "remove grant";
      grantBtn.textContent = "Allow access";
      grantBtn.addEventListener("click", async () => {
        try {
          await chrome.permissions.request({ origins: [origin] });
        } catch (err) {
          setStatus(err?.message || "Could not allow access.", "error");
        }
        renderList();
      });
      actions.append(grantBtn);
    }

    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "remove";
    removeBtn.textContent = "Remove";
    removeBtn.addEventListener("click", async () => {
      removeBtn.disabled = true;
      try {
        await Sites.remove(origin);
        // Also drop older https-only access, or it would be saved again.
        for (const variant of Sites.variants(origin)) {
          await chrome.permissions.remove({ origins: [variant] }).catch(() => {});
        }
        setStatus(`Removed ${Sites.label(origin)}.`, "ok");
      } catch (err) {
        setStatus(err?.message || "Could not remove site.", "error");
      }
      renderList();
    });
    actions.append(removeBtn);

    li.append(name, actions);
    listEl.append(li);
  }
}

formEl.addEventListener("submit", async (event) => {
  event.preventDefault();

  const parsed = parseHost(inputEl.value);
  if (!parsed) {
    setStatus("Enter a valid website address, e.g. www.example.com.", "error");
    inputEl.focus();
    return;
  }

  const origin = Sites.originForHost(
    parsed.host,
    parsed.wildcard || subdomainsEl.checked
  );

  try {
    const granted = await chrome.permissions.request({ origins: [origin] });
    if (!granted) {
      setStatus("Access not granted, so the website was not added.", "error");
      return;
    }
    await Sites.add(origin);
  } catch (err) {
    setStatus(err?.message || "Could not add website.", "error");
    return;
  }

  inputEl.value = "";
  setStatus(
    `Added ${Sites.label(origin)}. Open it, log in, then click the extension icon.`,
    "ok"
  );
  renderList();
});

chrome.permissions.onAdded.addListener(renderList);
chrome.permissions.onRemoved.addListener(renderList);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes[SITES_KEY]) renderList();
});

renderList();
inputEl.focus();
