// Runs on the OrderCloud portal in the extension's isolated world. Passes the
// impersonation token caught by portal-hook.js to the background script.
const PORTAL_SOURCE = "ordercloud-token-extension";
const BRIDGE_LOG = "[OrderCloud Token]";

window.addEventListener("message", (event) => {
  if (event.source !== window || event.origin !== window.location.origin) {
    return;
  }
  const message = event.data;
  if (
    !message ||
    message.source !== PORTAL_SOURCE ||
    message.type !== "IMPERSONATION_TOKEN"
  ) {
    return;
  }

  try {
    chrome.runtime
      .sendMessage({
        type: "SAVE_IMPERSONATION_TOKEN",
        url: message.url,
        data: message.data,
      })
      .then((result) => {
        if (result?.ok) {
          console.info(BRIDGE_LOG, "Impersonation token saved. Open the extension to copy it.");
        } else {
          console.warn(BRIDGE_LOG, "Extension rejected the token:", result);
        }
      })
      .catch((err) => {
        console.warn(BRIDGE_LOG, "Could not reach the extension. Reload this page.", err);
      });
  } catch (err) {
    // Extension reloaded: this page's bridge is stale until the page reloads.
    console.warn(BRIDGE_LOG, "Extension was reloaded. Reload this page.", err);
  }
});
