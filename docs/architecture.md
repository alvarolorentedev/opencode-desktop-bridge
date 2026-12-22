# Architecture

```text
Configuration:
  GUI app half ──Servers.List/Endpoint──┐
  TUI /bridge ─────admin API────────────┤──► catalog ──► bridge
  Web settings ────admin API────────────┘

OpenCode Mobile / any v2 client
        │ one OpenCode v2 server: /api/*, SSE, WebSockets
        ▼
opencode-desktop-bridge (server part inside the owner OpenCode server)
  ├─ manager       config, devices, sources, admin token, upstream tokens
  ├─ listener      /api/info, /api/health, /api/event, /auth/connect/:code
  ├─ control       /bridge/v1/admin/* (admin token, loopback Host only)
  ├─ aggregate     projects, sessions, pending permissions/forms, PTYs
  ├─ route         session ID · PTY ID · directory · project ID
  └─ config server /api/config, /api/model, /api/agent, …
        │ catalog.resolve(id): URL + bridge-owned headers
        ├────────────► owner / local OpenCode server
        ├────────────► remote OpenCode server A
        ├────────────► remote OpenCode server B
        └────────────► TUI / web manual servers

Psychoscript GUI halves (OpenCode Desktop 2.6+)
  window half  settings page + command, calls the bridge RPC
  app half     reports server keys/URLs, asks for sign-in codes

Phone ──https──► <route>.<tunnel-hostname> ──► OpenTunnel
                                              │
                    OpenCode server plugin ───┘
                    (server part, owns the route)
                              │ forwards to
                              ▼
                    bridge listener 127.0.0.1:<port>
```

The bridge runtime lives in the plugin's **server part**, inside the OpenCode server that loads the plugin. The Psychoscript GUI only draws the settings page and reports what the app knows; it never hosts the listener. The server part owns the HTTP listener, the admin control plane, WebSocket tunnels, the device store, the upstream credentials and the OpenTunnel route. That keeps one bridge implementation and needs no companion daemon.

The internet route uses the same device tunnel as `opencode pair --remote` and the plugin's `@opentunnel/client` dependency. The GUI asks for attach/detach over the `desktop-bridge.remote` RPC and receives the public bridge URL.

The bridge is a **virtual OpenCode server**: one API surface, one device token, one normal mobile profile per paired address. It is not a new execution engine and does not copy conversations. Every session, message, permission and terminal belongs to one real upstream server, which remains the source of truth.

## Runtime

- The **server part** (`src/server.mjs`) creates the manager, registers `desktop-bridge.bridge` and `desktop-bridge.remote` RPCs and stops the listener and tunnel when the plugin unloads. The manager persists its state through the host's plugin storage: config, devices, TUI/web sources, admin token and bridge-owned upstream tokens.
- The **window half** (`gui/init.js`) contributes the settings page and the open command. It reads a snapshot over RPC, subscribes to `rpc.desktop-bridge.bridge.changed`, and has a 10-second fallback poll.
- The **app half** (`gui/app.js`) reports `Servers.List()` entries with `Servers.Endpoint(key).url`, plus the owner key. `Servers.Endpoint` never exposes credentials (contract 1.22). When the manager says a server has no bridge-owned credential, the app half requests a short-lived code with `Server.PairAsync({ server })` and reports it; the server part redeems it at that server's `/auth/connect/<code>` and stores the token.
- The **owner server** is where the bridge RPC and pairing go: `local` when the window lists it, else `Servers.Current()`, else the first ready server. Both GUI halves use the same rule (`gui/owner.js`).
- The **web window** (`App.Platform === "web"`) keeps the old admin page: it calls `/bridge/v1/admin/*` through `Http.FetchAsync` with the bridge URL and admin token. It does not need the server part in the same process.
- The **TUI part** contributes the `/bridge` command. It writes the `tui` source through the admin control plane.
- The listener starts only when **Share servers** is enabled. Changing host, port or public URL restarts it. If a remote route was wanted, the manager re-attaches it after the listener restarts.
- Upstream credentials never leave the server part. The GUI receives URLs, status and short-lived pairing codes only; the phone receives a bridge device token.

## Sources and catalog

The bridge exposes one server list built by `src/core/catalog.js` from three sources:

- **desktop**: the servers reported by the GUI app half, with their endpoint URLs and bridge-owned credentials.
- **tui**: a manual list stored in the plugin's storage, written by the TUI `/bridge` command.
- **web**: a manual list stored in the plugin's storage, written by the web app's Desktop Bridge settings page.

Entries are deduplicated by normalized URL, with the GUI source first. The hidden list and the configuration-server selection apply to IDs from every source.

`src/core/control.js` is the admin control plane on the bridge listener. It accepts `GET /bridge/v1/admin/status`, `/servers`, `/sources/:source`, `PUT|POST /bridge/v1/admin/servers/:source`, `DELETE /bridge/v1/admin/servers/:source/:id`, and `POST /bridge/v1/admin/pair`. Every route requires the bridge admin token; the route handles CORS for the web settings page. It never carries conversation data and never exposes upstream passwords. `bridge.js` refuses admin requests whose `Host` is not loopback, so the tunnel cannot reach the control plane.

The data plane is unchanged: it still requires a bridge device token. The control plane only changes which servers the catalog exposes.

## Server discovery

```text
GUI app half                         server part (owner server)
Servers.List() + Endpoint(key) ──RPC──► registry.report([{id,name,url,…}])
                                          │
                                          ├─ catalog: GUI + TUI + web, dedupe, hidden, config server
                                          └─ upstream token per reported server id
```

`Servers.List()` is the only API that lists the servers the app knows, and `Servers.Endpoint(key)` gives each one's URL without credentials. The app half reports the list on setup and on `Servers.Changed`. The registry is now a single shared list instead of a union of open windows; the owner key is reported alongside it.

Servers that disappear from the list are removed. A server without a URL stays listed but is not exposed, since the bridge cannot reach it.

## Pairing

The bridge is not a pairing issuer; OpenCode's own pairing service is.

```text
Settings › Pair over the internet
        │
        ├─ manager → OpenTunnel attach(route, target)
        │              returns https://<route>.<tunnel-hostname>
        │
        ├─ window half → Server.PairAsync({ server: owner }) → 5-minute, single-use code
        │
        └─ window half → RPC pair({ mode, code, expiresIn })
                           │
                           ├─ server part → GET <owner>/auth/connect/<code>
                           │                 keeps the native token for upstream auth
                           ├─ server part keeps the code as a pending bridge pairing
                           └─ returns { link, command, code, urls, base, remote, expiresAt }
phone scans QR (Qr.Encode)                 │
        │                                 │
        ▼                                 │
GET <bridge-route>/auth/connect/<code> ───┘
        │
        ├─ bridge sees the pending code, issues brg1_… device token
        └─ otherwise redeems the code upstream (codes issued outside the settings page)
```

**Pair on this network** skips the tunnel step and uses the configured bind address (or `publicUrl`). Both modes issue the same native code and the same bridge device token; a phone may pair once per address. The QR payload is the native `{ code, urls }` shape, so no mobile changes are needed.

Using the native code as proof means the native pairing service remains the authority, while the phone receives a credential scoped to the bridge. Revoking a device is bridge-local and immediate. If the local server restarts, the server part loses the OpenTunnel route; the manager's 10-second check re-attaches it and the phone reconnects.

Upstream credentials are bootstrapped the same way: a code is redeemed once at `/auth/connect/<code>` and the returned token is stored by the bridge as `Basic opencode:<token>`. If a server cannot issue or redeem a code, it stays exposed without credentials, the settings page shows an error row, and the TUI/web manual sources can still add it with a typed password.

## Routing

| Pattern | Behaviour |
|---|---|
| `GET /auth/connect/:code` | Redeem a pending bridge code, or an upstream code, and issue a bridge device token. |
| `POST /api/pair` | Relay to the upstream pairing service for authenticated clients; the bridge never mints codes. |
| `GET /api/info`, `/api/health` | Synthetic. Upstream `pid`, `hostname`, `urls` and temp paths are removed. |
| `GET /api/event` | One upstream event stream per exposed server per client, merged and forwarded byte-for-byte. |
| `GET /api/project` | Aggregate, dedupe by worktree (configuration server first). Names carry the owning server when more than one is exposed. |
| `/api/project/:projectID/**` | Route by project index; unknown → configuration server. |
| `GET /api/fs/list` (absolute path) | Add-project browser: `/` and the browser's first listing show the exposed servers as `@server` roots, `/@server/…` browses that server, other absolute paths route by the longest known directory. |
| `GET /api/session` (no directory) | Aggregate pages; a synthetic cursor carries each server’s cursor. Titles carry the owning server when more than one is exposed. |
| `GET /api/session?…directory` | Route to the directory owner; titles carry the owning server. |
| `/api/session/:sessionID/**` | Route by session index; unknown IDs are discovered with a bounded fan-out. |
| `POST /api/session` | Read `location.directory`; route to that server; index the result. |
| `GET /api/session/active` | Merge maps. |
| `GET /api/permission/request`, `/api/form` | Merge `{data}` arrays; replies already carry `sessionID`, so they route by session. |
| `GET/POST /api/pty…` | By directory; `GET /api/pty` without one aggregates. |
| `/api/pty/:id/**`, persistent PTY, upgrades | Route by PTY index; unknown → configuration server. |
| `/api/location`, other `/api/fs/*`, `/api/vcs/*`, `/api/worktree*` | By directory or project ID; an `@server` segment in the directory is mapped to that server's real path. |
| `/api/config`, `/api/model`, `/api/agent`, `/api/command`, `/api/skill`, `/api/mcp`, `/api/provider`, `/api/integration`, `/api/credential`, `/api/experimental/*` | Configuration server. |
| other `/api/*` | Configuration server, or the directory owner when the request carries a directory. |
| non-`/api/*` | 404. |

The **configuration server** is selected in the settings page and defaults to the owner/local server. It supplies global catalogs and is used whenever a directory or project cannot be attributed to exactly one server.

## Indexes

The bridge keeps only routing indexes, never content:

- `sessionID → server`
- `ptyID → server`
- `projectID → server`
- `directory → set(server)` (unique owner or ambiguous)
- `server → filesystem anchor` (for `@server` browsing; `/`, or the server’s default location when `/` cannot be listed)
- `savedPermissionID → server`

They are learned from list responses, create responses and events. Removing a server drops its entries. A bridge restart leaves them empty; lists repopulate them, and a direct session request can discover its owner.

## Events and synchronization

- Each streaming client gets one upstream `/api/event` per exposed server. Upstream frames are parsed only for routing hints, then forwarded unchanged.
- A removed server closes its upstream and the bridge sends a synthetic `server.connected`, which makes mobile invalidate and refetch. An added server opens a stream and does the same.
- Upstream streams reconnect with exponential backoff. One failed server never closes the merged stream.
- A slow client is disconnected (`writableLength` cap); mobile reconnects and refetches. The bridge never buffers conversation events.
- Conversation state, running status, permissions and questions are synchronized by the upstream server, not by the bridge. Desktop and mobile see the same events because they read the same session.

## Failure isolation

- A dead upstream returns an empty contribution to aggregated lists; the rest still work.
- A completely unreachable set returns `502` with a generic message, never an upstream URL.
- A removed target returns `404` for its sessions and disappears from lists.
- The bridge binds one port. If the port is in use it reports an error and stays off rather than silently changing ports, so saved mobile profiles keep working.
- Internet pairing failing never stops local pairing. The platform route is separate from the listener; a failed attach leaves the local listener and existing LAN profiles intact.
- If the OpenCode server or its plugin restarts, the tunnel route is lost. The manager probes the remote status every 10 seconds and re-attaches while internet access is wanted.

## Repository layout

```text
gui/            Psychoscript manifest, window half, app half, native and web views, owner rule
src/core/       Node-only: routing, catalog, control plane, HTTP/WS proxy, merge, SSE, devices, bridge server
src/core/manager.js  Bridge runtime: config, devices, sources, admin, upstream tokens, listener, remote
src/core/remote.mjs  OpenTunnel controller (server part only; no Electron dependency)
src/server.mjs       Server plugin entry: registers the RPCs and owns the manager
src/server-rpc.mjs   RPC definitions and handlers
src/tui.ts      TUI `/bridge` control surface
test/           unit, catalog, control, HTTP aggregates/routing, SSE, WebSocket, manager, remote tunnel, GUI host, manifest
```

`src/core` is tested without Electron or Psychoscript. The GUI halves are loaded by the host from `gui/plugin.toml` (the package's `./gui-experimental` export) and tested against a fake host. The TUI part is loaded directly by the TUI from the package's `./tui` export; the server part is loaded by the OpenCode server from `./server`.
