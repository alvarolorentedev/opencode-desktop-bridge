# Limits of the single-server view

The bridge presents one OpenCode v2 server so an unmodified client can use every Desktop server. These limits are the cost of that view.

## Global configuration

`/api/config`, `/api/model`, `/api/agent`, `/api/command`, `/api/skill`, `/api/mcp`, `/api/provider` and related catalogs come from the **configuration server** selected in settings (Desktop’s own server by default).

- Existing sessions keep their own model and agent from their server.
- Changing a model or agent to one the session’s server does not have fails on that server.
- Creating a session on a remote project uses the globally selected model/agent; if that server lacks it, creation fails.
- The app shows one model list, not one per server.

Configure the same providers/models on the machines you expose if you switch models often.

## Duplicate project paths

Projects are deduplicated by worktree path. If two servers have `/work/app`, the phone shows one project and sends new-session/file/VCS operations to the configuration server. Sessions from both servers still appear and open by ID.

## Server removal

Removing a server from Desktop removes its projects and sessions from aggregated lists. An open chat reports that the session is no longer available. The phone cannot distinguish this from deletion, and there is no per-server “offline” badge in this mode.

## Server identity

With more than one exposed server, project names and chat titles carry a `Server · ` prefix, and the add-project folder browser lists the servers as `@Server` roots. The bridge strips the prefix from a chat rename before writing it upstream; upstream projects and sessions keep their real names and titles.

Folder browsing across machines is a bridge mapping, not an upstream path:

- `/` lists the exposed servers when more than one is exposed.
- `/@Server/…` maps to an absolute path on that server. The `@` namespace is reserved; a real top-level folder with the same name is shadowed.
- The add-project browser opens on the server roots, so the first listing is the server list; absolute folder listings also include the `@Server` entries.
- A Windows server that cannot list `/` anchors its tree on its default location; browsing then stays inside that folder.

## Working directory on the bridge profile

Keep the bridge connection’s `directory` empty. The pairing flow does. A non-empty working directory is sent as a scope on `/api/session`, so the phone sees only that project instead of every server’s projects.

## Routed-by-default behavior

Some endpoints are not part of the core session surface (for example experimental APIs and provider OAuth callbacks). They go to the configuration server, unless they carry a `directory` or `location[directory]` query, in which case they go to that directory’s server. If a feature exists only on another server, it is not reachable through that route.

## Sources

- The GUI app half is the live source; it reports every listed server's key and endpoint URL. TUI and web entries are stored in the bridge and survive restarts.
- Duplicate URLs collapse to one target; the GUI entry wins over TUI and web entries.
- TUI and web entries have no health check. An offline server fails per request and stays in the list.
- The TUI `/bridge` command only edits the bridge. The TUI must still connect with `--server` to see the merged view.
- The web app's server list is browser-local. Syncing writes a copy into the bridge; it does not make the browser's list shared by itself. Under contract 1.22 a plugin cannot read another server's password (`Servers.Endpoint` never exposes credentials), so the web sync writes URLs only: type passwords from the TUI or the admin API. The bridge uses the URLs as the browser sees them, so make sure they are reachable from the machine running the server part (`localhost` means the browser's machine).
- TUI clients send upstream passwords to the bridge. The admin token is a bearer credential, and the admin API is loopback-only. Use `http://127.0.0.1:<port>` for those surfaces.

## Internet pairing

- **Pair over the internet** joins the same OpenTunnel device tunnel as **Settings › Pairing › Remote access** and claims a random `bridge-…` route. It does not create a second tunnel or account.
- A phone already paired to the **native** remote URL needs one extra scan for the bridge URL. The native route points at the bare OpenCode server; redirecting it would need an OpenCode core/Desktop change.
- The route is owned by the plugin's **server part** inside the local OpenCode server. Restart Desktop after installing or updating the plugin so it loads. Without it, internet pairing reports an error; local pairing still works.
- The server part needs `@opentunnel/client` (installed with the plugin) and Node 22/Bun 1.4+ in the OpenCode server. Older servers fail internet pairing only.
- The tunnel hostname is stable while the OpenTunnel identity exists. Resetting/removing the tunnel changes it; paired phones must pair again.
- The native **Remote access** switch is independent. The bridge does not flip it; turning it off does not remove the bridge route. Use **Advanced › Turn off internet access** or turn off **Share servers**.
- If the OpenCode server restarts, the server part loses the route. The manager checks remote status every 10 seconds and re-attaches while internet access is wanted.
- The remote route target is the bridge listener on the same machine. A remote configuration server cannot own it.
- The admin API stays loopback-only through the tunnel; a remote browser cannot use it even with the admin token.

## Protocols

- Upstream servers must speak OpenCode v2. v1 servers cannot be exposed.
- TUI and web manual sources authenticate with HTTP Basic (`opencode:<password>`). Servers that require OIDC, custom headers or client certificates must be configured in Desktop instead.
- Upstream servers using OIDC, custom gateway headers or per-server certificates cannot be exposed by the bridge: it has no access to Desktop's connection form secrets. It can only use credentials bootstrapped by redeeming a pairing code or passwords typed into a manual source.
- Upstream HTTPS certificates must be trusted by the OpenCode server process. Desktop's per-server certificate overrides are not available to the bridge.

## Pairing

- `opencode pair` must use `--url <bridge>`; without it, the CLI prints the local server's own addresses.
- The CLI’s **printed link** drops a bridge path prefix; its **QR** and the settings-page link keep it.
- The CLI and the app must use the same pairing service instance (same channel/version). The settings page asks the owner server directly with `Server.PairAsync`, which is the reliable path.
- `opencode pair --url` is not supported for a bridge in front of a **different** machine; it always issues the code on the local service.
- A device pairs per address. Pairing the same phone over the internet and on the network creates two entries; that is the supported way to keep a LAN fallback.

## Runtime

- Browser clients: the data plane does not enable CORS and browser WebSockets cannot attach the device token header. Native clients (including OpenCode Mobile) work; the mobile web build and arbitrary browser pages do not. The web app's Desktop Bridge settings page only calls the admin control API, which does allow CORS — but only over loopback.
- The admin API refuses requests whose `Host` is not loopback. The TUI and web settings pages must use `http://127.0.0.1:<port>`, not the tunnel URL.
- The bridge runs only while the OpenCode server hosting its server part runs. The GUI app half reports the servers the app lists; if no window is open, the list is whatever the app half last reported.
- The listener uses one fixed port. If the port is taken, the bridge reports an error instead of moving, because local mobile profiles store the URL. The internet profile stores the tunnel URL and is unaffected by the local port.
- TLS is terminated by OpenTunnel for internet pairing and outside the bridge for the local/manual mode.
- WebSocket tunnels authenticate before dialing and are closed on device revocation.

## Future API drift

Unknown `/api/*` routes are forwarded to the configuration server. A new session-scoped endpoint that the bridge does not classify may therefore target the wrong server. Pin the plugin to a tested OpenCode 2.6 version and add a routing rule when adopting a new API area.
