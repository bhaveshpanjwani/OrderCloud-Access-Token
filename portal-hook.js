// Runs in the OrderCloud portal page itself (MAIN world), because extensions
// can't read network responses. Runs on ordercloud.sitecorecloud.io (and the
// older portal.ordercloud.io). When the portal fetches an impersonation token
// (GET https://portal.ordercloud.io/api/v2/marketplace/token?clientId=...), pass it to
// portal-bridge.js, which hands it to the extension. Nothing else is read.
(() => {
  const TOKEN_URL_RE = /\/token\?(?:[^#]*&)?clientId=/i;
  const SOURCE = "ordercloud-token-extension";
  const LOG = "[OrderCloud Token]";

  console.info(LOG, "Watching for impersonation tokens in", window.location.href);

  function report(url, data) {
    if (!data || typeof data.access_token !== "string" || !data.access_token) {
      console.warn(LOG, "Token response had no access_token:", url);
      return;
    }
    console.info(LOG, "Impersonation token response seen:", url);
    window.postMessage(
      {
        source: SOURCE,
        type: "IMPERSONATION_TOKEN",
        url: String(url || ""),
        data: {
          access_token: data.access_token,
          expires_in: Number(data.expires_in) || 0,
          coreapi_url:
            typeof data.coreapi_url === "string" ? data.coreapi_url : "",
        },
      },
      window.location.origin
    );
  }

  // fetch
  const originalFetch = window.fetch;
  if (typeof originalFetch === "function") {
    window.fetch = async function (...args) {
      const response = await originalFetch.apply(this, args);
      try {
        const input = args[0];
        const url = response.url || (input && input.url) || String(input);
        if (TOKEN_URL_RE.test(url) && !response.ok) {
          console.warn(LOG, "Token request failed:", response.status, url);
        }
        if (response.ok && TOKEN_URL_RE.test(url)) {
          response
            .clone()
            .json()
            .then((data) => report(url, data))
            .catch(() => {});
        }
      } catch {
        // Never break the portal's own request.
      }
      return response;
    };
  }

  // XMLHttpRequest (Angular's HttpClient uses this)
  const urls = new WeakMap();
  const originalOpen = XMLHttpRequest.prototype.open;
  const originalSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    try {
      urls.set(this, String(url));
    } catch {
      // ignore
    }
    return originalOpen.call(this, method, url, ...rest);
  };

  XMLHttpRequest.prototype.send = function (...args) {
    try {
      if (TOKEN_URL_RE.test(urls.get(this) || "")) {
        this.addEventListener("load", () => {
          try {
            if (this.status < 200 || this.status >= 300) {
              console.warn(LOG, "Token request failed:", this.status);
              return;
            }
            let data = null;
            if (this.responseType === "json") {
              data = this.response;
            } else if (this.responseType === "" || this.responseType === "text") {
              data = JSON.parse(this.responseText);
            }
            report(this.responseURL || urls.get(this), data);
          } catch (err) {
            console.warn(LOG, "Could not read token response:", err);
          }
        });
      }
    } catch {
      // ignore
    }
    return originalSend.apply(this, args);
  };
})();
