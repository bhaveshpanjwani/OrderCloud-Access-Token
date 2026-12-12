# OrderCloud Token

A Chrome extension (Manifest V3) that reads and copies OrderCloud access tokens:

- **Session tokens** — read directly from a site's `*.access_token` / `*.access-token` cookie, for any website you add.
- **Impersonation tokens** — captured automatically when you impersonate a user in the OrderCloud portal (`ordercloud.sitecorecloud.io` or `portal.ordercloud.io`).

## Features

- One-click copy of the current site's OrderCloud access token from the toolbar popup.
- Decodes the token's JWT payload to show the associated user email (`usr` claim).
- Add/remove sites you want token access for, with optional subdomain coverage, via the options page.
- Captures impersonation tokens issued by the OrderCloud portal's marketplace token endpoint, with a live expiry countdown.
- Access to each site is opt-in: nothing is read until you grant host permission for it.

## Installation (unpacked / developer mode)

1. Open `chrome://extensions`.
2. Enable **Developer mode** (top right).
3. Click **Load unpacked** and select this project folder.
4. Pin the extension to the toolbar for quick access.

## Usage

### Session token
1. Click **Manage websites** (or open the options page) and add the site you want a token for, e.g. `www.example.com`.
2. Grant the permission prompt Chrome shows.
3. Open that site and log in.
4. Click the extension icon — the token and decoded email are shown, with a **Copy** button.

### Impersonation token
1. Open the OrderCloud portal (`ordercloud.sitecorecloud.io` or `portal.ordercloud.io`) and impersonate a user.
2. Click the extension icon — the impersonation token section fills in automatically, with time-to-expiry and a **Copy** button.
3. If prompted, allow the extension access to the portal origin so it can observe the token response.

## File overview

| File | Purpose |
|---|---|
| `manifest.json` | Extension manifest (MV3), permissions, content scripts. |
| `background.js` | Service worker: resolves session token cookies for the active tab, receives impersonation tokens, manages granted site permissions. |
| `sites.js` | Shared storage helper for the list of user-added websites. |
| `popup.html` / `popup.js` / `popup.css` | Toolbar popup UI: shows session and impersonation tokens. |
| `options.html` / `options.js` / `options.css` | Options page: add/remove websites and manage their permissions. |
| `portal-hook.js` | Injected into the OrderCloud portal page (MAIN world) to observe `fetch`/`XHR` calls to the token endpoint. |
| `portal-bridge.js` | Injected into the portal page (isolated world) to relay the captured token from `portal-hook.js` to the background script. |

## Permissions

- `cookies` — to read the OrderCloud session cookie for sites you've added.
- `activeTab` — to identify the current tab's site.
- `storage` — to persist the list of added sites and the captured impersonation token (`chrome.storage.session`, cleared when Chrome closes).
- `optional_host_permissions` (`*://*/*`) — requested per-site, only after you explicitly add that site.

No token or site data leaves the browser; everything is read and stored locally.
