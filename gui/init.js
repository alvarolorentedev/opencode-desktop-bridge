"use strict"

const plugin = require("@opencode/plugin")
const strings = require("./strings.js")
const { ownerKey } = require("./owner.js")
const { renderPage } = require("./view.js")
const { renderWebPage } = require("./web-view.js")

const RPC_ID = "desktop-bridge.bridge"
const CHANGED = "rpc.desktop-bridge.bridge.changed"
const POLL_MS = 10000
const DEFAULT_URL = "http://127.0.0.1:47821"

module.exports = plugin.defineWindow((ctx) => {
  const services = ctx.services
  const Servers = services.Servers
  const Server = services.Server
  const Layout = services.Layout
  const System = services.System
  const Qr = services.Qr
  const App = services.App
  const I18n = services.I18n
  const Http = services.Http
  const Store = services.Store

  const t = (key, args) => {
    const value = I18n.T(key, args)
    if (value !== key) return value
    let fallback = strings[key] || key
    for (const [name, replacement] of Object.entries(args || {})) {
      fallback = fallback.split(`{{${name}}}`).join(String(replacement))
    }
    return fallback
  }
  const message = (error) => (error instanceof Error ? error.message : String(error || ""))

  const signal = ctx.CreateSignal()
  const touch = () => signal.Fire()
  const owner = () => ownerKey(Servers)

  const editors = {
    host: ctx.CreateEditor("127.0.0.1"),
    port: ctx.CreateEditor("47821"),
    publicUrl: ctx.CreateEditor(""),
    webUrl: ctx.CreateEditor(DEFAULT_URL),
    webToken: ctx.CreateEditor(""),
  }
  const webStore = Store.Value("web", { url: DEFAULT_URL, token: "" })
  const storedWeb = webStore.Get() || { url: DEFAULT_URL, token: "" }
  editors.webUrl.SetText(storedWeb.url || DEFAULT_URL)
  editors.webToken.SetText(storedWeb.token || "")

  const state = {
    snapshot: undefined,
    pairing: undefined,
    error: "",
    tuiToken: "",
    refreshing: false,
    web: { list: [], output: "", error: "" },
  }

  let connection
  let serversConnection
  let poll

  async function call(method, input) {
    const key = owner()
    if (!key) throw new Error(t("noOwner"))
    const response = await Server.RpcAsync(RPC_ID, method, input || {}, { server: key })
    if (!response || !response.ok) {
      const body = response && response.json
      throw new Error((body && body.message) || (response && response.error) || t("requestFailed"))
    }
    return response.json ? response.json.output : undefined
  }

  function apply(snapshot) {
    if (!snapshot) return
    state.snapshot = snapshot
    const config = snapshot.config || {}
    if (!editors.host.Focused()) editors.host.SetText(config.host || "127.0.0.1")
    if (!editors.port.Focused()) editors.port.SetText(String(config.port || 47821))
    if (!editors.publicUrl.Focused()) editors.publicUrl.SetText(config.publicUrl || "")
  }

  async function refresh() {
    if (state.refreshing) return
    state.refreshing = true
    try {
      apply(await call("snapshot"))
      state.error = ""
    } catch (error) {
      state.error = message(error)
    } finally {
      state.refreshing = false
      touch()
    }
  }

  function subscribe() {
    if (connection) connection.Disconnect()
    connection = undefined
    const key = owner()
    if (!key) return
    connection = Server.OnEvent(CHANGED, { server: key }).Connect(() => {
      void refresh()
    })
  }

  async function act(run) {
    state.error = ""
    try {
      apply(await run())
    } catch (error) {
      state.error = message(error)
    }
    touch()
  }

  function browserServers() {
    const bridgeUrl = normalize(editors.webUrl.Text().trim() || DEFAULT_URL)
    const result = []
    for (const item of Servers.List() || []) {
      const endpoint = Servers.Endpoint(item.key)
      if (!endpoint || !endpoint.url) continue
      const url = normalize(endpoint.url)
      if (!url || url === bridgeUrl) continue
      result.push({ name: item.name, url })
    }
    return result
  }

  function normalize(value) {
    const text = String(value || "").trim().replace(/\/+$/, "")
    if (!/^https?:\/\//i.test(text)) return undefined
    if (/^https?:\/\/[^/]*@/i.test(text)) return undefined
    return text
  }

  async function admin(path, options = {}) {
    const base = (editors.webUrl.Text().trim() || DEFAULT_URL).replace(/\/+$/, "")
    const token = editors.webToken.Text().trim()
    webStore.Set({ url: base, token })
    if (!token) throw new Error(t("adminTokenMissing"))
    const headers =
      options.body === undefined
        ? { authorization: `Bearer ${token}` }
        : { authorization: `Bearer ${token}`, "content-type": "application/json" }
    const response = await Http.FetchAsync({
      url: `${base}/bridge/v1/admin${path}`,
      method: options.method || "GET",
      headers,
      body: options.body,
      timeout: 20,
    })
    const body = response.json || {}
    if (!response.ok) throw new Error((body && body.message) || `Request failed (${response.status})`)
    return body
  }

  function webRun(run) {
    return async () => {
      state.web.error = ""
      try {
        state.web.output = (await run()) || ""
      } catch (error) {
        state.web.error = message(error)
      }
      state.web.list = browserServers()
      touch()
    }
  }

  const actions = {
    refresh,
    setEnabled: (enabled) => act(() => call("setEnabled", { enabled })),
    setRemote: (enabled) => act(() => call("setRemote", { enabled })),
    saveNetwork: () => {
      const port = Number(editors.port.Text())
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        state.error = t("invalidPort")
        touch()
        return
      }
      return act(() =>
        call("setNetwork", {
          host: editors.host.Text().trim() || "127.0.0.1",
          port,
          publicUrl: editors.publicUrl.Text().trim(),
        }),
      )
    },
    setHidden: (id, exposed) => {
      const hidden = new Set((state.snapshot && state.snapshot.config.hiddenServers) || [])
      if (exposed) hidden.delete(id)
      else hidden.add(id)
      return act(() => call("setHidden", { ids: [...hidden] }))
    },
    setConfigServer: (id) => act(() => call("setConfigServer", { id })),
    revokeDevice: (id) => act(() => call("revokeDevice", { id })),
    createDevice: async () => {
      state.error = ""
      try {
        const result = await call("createDevice", { name: "TUI" })
        state.tuiToken = result.token
      } catch (error) {
        state.error = message(error)
      }
      touch()
    },
    pair: (mode) =>
      act(async () => {
        if (!state.snapshot || !state.snapshot.config.enabled) await call("setEnabled", { enabled: true })
        const key = owner()
        if (!key) throw new Error(t("noOwner"))
        const issued = await Server.PairAsync({ server: key })
        if (!issued || !issued.code) throw new Error(t("pairCodeFailed"))
        const result = await call("pair", { mode, code: issued.code, expiresIn: issued.expiresIn })
        let qr = ""
        try {
          qr = Qr.Encode(JSON.stringify({ code: result.code, urls: result.urls })).icon
        } catch {
          qr = ""
        }
        state.pairing = { ...result, qr }
        return call("snapshot")
      }),
    pairAgain: () => actions.pair(state.pairing && state.pairing.remote ? "remote" : "local"),
    copy: (value) => {
      try {
        if (value) System.CopyText(value)
      } catch {
        // The clipboard is best-effort.
      }
      touch()
    },
    webSync: webRun(async () => {
      const result = await admin("/servers/web", {
        method: "PUT",
        body: JSON.stringify({ servers: browserServers() }),
      })
      return t("syncDone", { count: Array.isArray(result.data) ? result.data.length : 0 })
    }),
    webPair: webRun(async () => {
      const result = await admin("/pair", { method: "POST" })
      return result.link || ""
    }),
    webStatus: webRun(async () => {
      const result = await admin("/status")
      const sources = (result.sources || []).map((source) => `${source.name}: ${source.count}`).join(" · ")
      return `${result.baseUrl || ""}${sources ? ` · ${sources}` : ""}`
    }),
  }

  const entries = [
    { id: "desktop-bridge.enabled", title: t("enabled"), description: t("shareServersHint") },
    { id: "desktop-bridge.remote", title: t("remote") },
    { id: "desktop-bridge.pair", title: t("pairing") },
    { id: "desktop-bridge.config-server", title: t("configServer") },
    { id: "desktop-bridge.admin-token", title: t("adminToken") },
  ]

  ctx.AddSettingsPage({
    id: "desktop-bridge",
    title: t("title"),
    description: App.Platform === "web" ? t("webPageDescription") : t("description"),
    icon: "server",
    entries,
    render: (view) => {
      return view.Memo("desktop-bridge", `${signal.Version()}:${App.Platform}`, () => {
        if (App.Platform === "web") return renderWebPage(view, { state, actions, t, editors })
        return renderPage(view, { state, actions, t, i18n: I18n, editors })
      })
    },
  })

  ctx.AddCommand({
    id: "open",
    title: t("open"),
    group: t("commandGroup"),
    run: () => Layout.OpenSettings("desktop-bridge"),
  })

  subscribe()
  serversConnection = Servers.Changed.Connect(() => {
    subscribe()
    void refresh()
  })
  void refresh()
  poll = setInterval(() => {
    if (state.snapshot) void refresh()
  }, POLL_MS)

  ctx.Disposing.Connect(() => {
    if (connection) connection.Disconnect()
    if (serversConnection) serversConnection.Disconnect()
    if (poll) clearInterval(poll)
  })
})
