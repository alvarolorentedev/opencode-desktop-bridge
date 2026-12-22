"use strict"

const ui = require("@opencode/ui")

function statusLine(t, status) {
  if (status.state === "running") return t("running")
  if (status.state === "starting") return t("starting")
  if (status.state === "error") return `${t("failed")} · ${status.error || ""}`
  return t("stopped")
}

function remoteLine(t, remote) {
  if (remote.state === "on") return `${t("remoteOn")} · ${remote.url || ""}`
  if (remote.state === "starting") return t("remoteStarting")
  if (remote.state === "error") return `${t("remoteFailed")} ${remote.error || ""}`
  return t("remoteOff")
}

function serverLabel(t, server) {
  if (server.source && server.source !== "desktop") return server.source
  if (server.builtin) return t("desktopSource")
  if (!server.connected) return t("offline")
  return ""
}

function pairingCard(t, i18n, actions, pairing) {
  const line = (value) => ui.text(value, { mono: true, selectable: true, wrap: true, color: "text-weak" })
  return ui.frame({ border: "border-weak", radius: 8, pad: 12, gap: 8 }, [
    pairing.qr
      ? ui.frame({ fill: ui.hex("#FFFFFF"), pad: 8, radius: 8, align: "center" }, [
          ui.icon(pairing.qr, { w: 200, h: 200, color: ui.hex("#000000") }),
        ])
      : null,
    line(pairing.link),
    line(pairing.command),
    ui.row({ gap: 8, wrap: true }, [
      ui.button({ text: t("copyLink"), variant: "neutral", onPress: () => actions.copy(pairing.link) }),
      ui.button({ text: t("copyCommand"), variant: "ghost", onPress: () => actions.copy(pairing.command) }),
      ui.button({ text: t("newCode"), variant: "ghost", onPress: () => actions.pairAgain() }),
    ]),
    ui.text(t("expiresAt"), { color: "text-weak" }, i18n.Date(pairing.expiresAt, "time")),
    ui.text(pairing.remote ? t("pairRemoteHint") : t("pairLocalHint"), { color: "text-weak" }),
  ])
}

function renderPage(view, context) {
  const { state, actions, t, i18n, editors } = context
  const snapshot = state.snapshot
  if (!snapshot) {
    return ui.col({ gap: 12, pad: 20, scrollY: true }, [
      ui.text(t("mainStarting"), { color: "text-weak" }),
      state.error ? ui.text(state.error, { color: "status-danger" }) : null,
      ui.button({ text: t("retry"), variant: "neutral", onPress: () => actions.refresh() }),
    ])
  }

  const config = snapshot.config || {}
  const status = snapshot.status || { state: "off", addresses: [] }
  const remote = snapshot.remote || { state: "off", url: "", error: "" }
  const servers = Array.isArray(snapshot.servers) ? snapshot.servers : []
  const devices = Array.isArray(snapshot.devices) ? snapshot.devices : []

  const share = [
    ui.settingsRow(
      { id: "desktop-bridge.enabled", title: t("enabled"), description: t("shareServersHint") },
      ui.switch({ checked: Boolean(config.enabled), onChange: (event) => actions.setEnabled(event.checked) }),
    ),
    ui.settingsRow({ id: "desktop-bridge.status", title: t("status"), description: statusLine(t, status) }),
    ui.settingsRow(
      { id: "desktop-bridge.remote", title: t("remote"), description: remoteLine(t, remote) },
      ui.row({ gap: 8, wrap: true }, [
        remote.state === "error"
          ? ui.button({ text: t("retry"), variant: "primary", onPress: () => actions.setRemote(true) })
          : null,
        config.remoteEnabled
          ? ui.button({ text: t("disableRemote"), variant: "ghost", onPress: () => actions.setRemote(false) })
          : null,
      ]),
    ),
    ui.settingsRow(
      { id: "desktop-bridge.pair", title: t("pairing") },
      ui.row({ gap: 8, wrap: true }, [
        ui.button({ text: t("pairRemote"), variant: "primary", onPress: () => actions.pair("remote") }),
        ui.button({ text: t("pairLocal"), variant: "neutral", onPress: () => actions.pair("local") }),
      ]),
    ),
  ]

  const serverRows = servers.length
    ? servers.map((server) =>
        ui.settingsRow(
          {
            id: `desktop-bridge.server-${server.id}`,
            title: server.name,
            description: serverLabel(t, server),
          },
          ui.checkbox({
            text: t("expose"),
            checked: Boolean(server.exposed),
            onChange: (event) => actions.setHidden(server.id, event.checked),
          }),
        ),
      )
    : [ui.text(t("noServers"), { color: "text-weak", pad: 8 })]

  const deviceRows = devices.length
    ? devices.map((device) =>
        ui.settingsRow(
          {
            id: `desktop-bridge.device-${device.id}`,
            title: device.name,
            description: t("paired", {
              created: i18n.RelativeTime(Math.round((device.createdAt - Date.now()) / 60000), "minute"),
              seen: i18n.RelativeTime(Math.round((device.lastSeenAt - Date.now()) / 60000), "minute"),
              expires: i18n.Date(device.expiresAt, "monthDayYear"),
            }),
          },
          ui.button({ text: t("revoke"), variant: "danger", onPress: () => actions.revokeDevice(device.id) }),
        ),
      )
    : [ui.text(t("noDevices"), { color: "text-weak", pad: 8 })]

  const configOptions = servers
    .filter((server) => server.exposed || server.configServer)
    .map((server) => ({ value: server.id, label: server.name }))
  const configSelected = (servers.find((server) => server.configServer) || {}).id || ""

  const tuiCommand = state.tuiToken
    ? `OPENCODE_PASSWORD=${state.tuiToken} opencode --server http://127.0.0.1:${status.port}`
    : ""

  const advanced = [
    ui.settingsRow(
      { id: "desktop-bridge.host", title: t("host"), description: t("hostHint") },
      ui.field({ editor: editors.host, mono: true }),
    ),
    ui.settingsRow(
      { id: "desktop-bridge.port", title: t("port"), description: t("portHint") },
      ui.field({ editor: editors.port, mono: true }),
    ),
    ui.settingsRow(
      { id: "desktop-bridge.public-url", title: t("publicUrl"), description: t("publicUrlHint") },
      ui.field({ editor: editors.publicUrl, mono: true, placeholder: "https://…" }),
    ),
    ui.settingsRow(
      { id: "desktop-bridge.save", title: t("network") },
      ui.button({ text: t("save"), variant: "primary", onPress: () => actions.saveNetwork() }),
    ),
    ui.settingsRow(
      { id: "desktop-bridge.config-server", title: t("configServer"), description: t("configServerHint") },
      configOptions.length
        ? ui.select({
            value: configSelected,
            options: configOptions,
            onChange: (event) => actions.setConfigServer(event.value),
          })
        : ui.text(t("notReady"), { color: "text-weak" }),
    ),
    ui.settingsRow(
      { id: "desktop-bridge.admin-token", title: t("adminToken"), description: t("adminTokenHint") },
      ui.row({ gap: 8, align: "center", wrap: true }, [
        ui.text(snapshot.adminToken || "", { mono: true, selectable: true, truncate: true, maxW: 220 }),
        ui.button({ text: t("copy"), variant: "ghost", onPress: () => actions.copy(snapshot.adminToken || "") }),
      ]),
    ),
    ui.settingsRow(
      { id: "desktop-bridge.tui-token", title: t("tuiToken"), description: t("tuiTokenHint") },
      state.tuiToken
        ? ui.button({ text: t("copy"), variant: "ghost", onPress: () => actions.copy(state.tuiToken) })
        : ui.button({ text: t("createTuiToken"), variant: "neutral", onPress: () => actions.createDevice() }),
    ),
    state.tuiToken
      ? ui.settingsRow(
          { id: "desktop-bridge.tui-command", title: t("tuiToken"), description: tuiCommand },
          ui.button({ text: t("copy"), variant: "ghost", onPress: () => actions.copy(tuiCommand) }),
        )
      : null,
    ui.settingsRow({ id: "desktop-bridge.web-hint", title: t("tuiWeb"), description: t("webHint") }),
  ].filter(Boolean)

  const diagnostics = [
    ["bridge-url", t("bridgeUrl"), status.baseUrl || "—"],
    ["remote-url", t("remote"), remote.url || t("remoteOff")],
    ["addresses", t("addresses"), (status.addresses || []).join("  ·  ") || "—"],
    ["version", t("version"), `bridge ${snapshot.bridgeVersion} · desktop ${snapshot.appVersion}`],
    ["owner", t("ownerServer"), `${snapshot.ownerKey || "—"} · ${snapshot.ownerReady ? t("ready") : t("notReady")}`],
  ].map(([id, title, value]) =>
    ui.settingsRow({ id: `desktop-bridge.diag-${id}`, title, description: String(value) }),
  )

  return ui.col({ gap: 18, pad: 20, scrollY: true }, [
    ui.settingsList({ title: t("shareServers") }, share),
    state.pairing ? pairingCard(t, i18n, actions, state.pairing) : null,
    state.error ? ui.text(state.error, { color: "status-danger" }) : null,
    snapshot.needsAuth && snapshot.needsAuth.length ? ui.text(t("authNeeded"), { color: "status-warning" }) : null,
    ui.settingsList({ title: t("servers"), catalog: true }, serverRows),
    ui.settingsList({ title: t("devices") }, deviceRows),
    ui.settingsList({ title: t("advanced") }, advanced),
    ui.settingsList({ title: t("diagnostics") }, diagnostics),
  ])
}

module.exports = { renderPage }
