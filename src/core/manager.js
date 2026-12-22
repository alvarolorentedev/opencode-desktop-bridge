"use strict"

/**
 * The bridge runtime. It runs in the OpenCode server part, so the listener,
 * the admin control plane, the device store and the OpenTunnel route all live
 * next to the upstream servers instead of in the Desktop process.
 */

const { createBridge } = require("./bridge.js")
const { createCatalog } = require("./catalog.js")
const { createControlPlane } = require("./control.js")
const { createDeviceStore } = require("./devices.js")
const { createServerRegistry } = require("./registry.js")
const { issuePairing, redeemPairing } = require("./native.js")
const { DEFAULT_CONFIG, normalizeConfig, reachableAddresses, addressHint } = require("./config.js")
const { basicAuth, errorMessage, randomId } = require("./util.js")

const RETRY_MS = 10000

function memoryStorage() {
  const values = new Map()
  return {
    async get(key) {
      return values.get(key)
    },
    async set(key, value) {
      values.set(key, value)
    },
  }
}

function devicesOf(value) {
  if (!Array.isArray(value)) return []
  return value.filter(
    (item) =>
      item &&
      typeof item.id === "string" &&
      typeof item.name === "string" &&
      typeof item.hash === "string" &&
      typeof item.expiresAt === "number",
  )
}

function sourcesOf(value) {
  const source = value && typeof value === "object" ? value : {}
  const list = (items) =>
    (Array.isArray(items) ? items : []).filter(
      (item) => item && typeof item.id === "string" && typeof item.url === "string" && typeof item.name === "string",
    )
  return { tui: list(source.tui), web: list(source.web) }
}

function upstreamOf(value) {
  const result = {}
  if (!value || typeof value !== "object") return result
  for (const [id, entry] of Object.entries(value)) {
    if (!entry || typeof entry.authorization !== "string" || !entry.authorization) continue
    result[id] = { authorization: entry.authorization, at: Number(entry.at) || 0 }
  }
  return result
}

function createManager(options = {}) {
  const storage = options.storage || memoryStorage()
  const log = options.log || (() => {})
  const appVersion = options.appVersion || "0.0.0"
  const bridgeVersion = options.bridgeVersion || "0.0.0"
  const onChange = options.onChange || (() => {})
  const remote = options.remote || {
    attach: async () => ({ url: "", route: "" }),
    detach: async () => {},
    status: () => ({ state: "off", url: "", error: "" }),
  }

  const state = {
    config: { ...DEFAULT_CONFIG },
    configError: "",
    devices: [],
    sources: { tui: [], web: [] },
    admin: { token: "" },
    upstream: {},
  }

  let writes = Promise.resolve()
  function persist(key, value) {
    const payload = value === undefined ? undefined : JSON.parse(JSON.stringify(value))
    writes = writes
      .then(() => storage.set(key, payload))
      .catch((error) => log("warn", "bridge storage write failed", { key, error: errorMessage(error) }))
    return writes
  }

  function setConfig(next) {
    const normalized = normalizeConfig(next)
    state.config = normalized.value
    state.configError = normalized.error || ""
    void persist("config", state.config)
    return state.config
  }

  function getConfig() {
    return state.config
  }

  const devices = createDeviceStore({
    load: () => state.devices,
    save: (next) => {
      state.devices = next
      void persist("devices", next)
    },
    log,
  })

  function readSource(id) {
    return Array.isArray(state.sources[id]) ? state.sources[id] : []
  }

  function writeSource(id, list) {
    state.sources = { ...state.sources, [id]: list }
    void persist("sources", state.sources)
  }

  function manualEntries(list) {
    return (Array.isArray(list) ? list : []).map((item) => ({
      id: item.id,
      name: item.name,
      url: item.url,
      headers: item.password ? { authorization: basicAuth(item.password) } : undefined,
      connected: true,
    }))
  }

  let owner = ""
  const pending = new Map()
  let bridge
  let catalog
  let control
  let registry
  let status = { state: "off", error: "", baseUrl: "", addresses: [], port: DEFAULT_CONFIG.port }
  let applying = Promise.resolve()
  let remoteQueue = Promise.resolve()
  let timer
  let disposed = false

  function changed() {
    try {
      onChange()
    } catch (error) {
      log("warn", "bridge change listener failed", { error: errorMessage(error) })
    }
  }

  function entries() {
    return registry ? registry.servers() : []
  }

  function ownerEndpoint() {
    const item = entries().find((entry) => entry.id === owner && entry.url)
    if (!item) return undefined
    // Reuse the bridge-owned upstream credential: Desktop's sidecar requires
    // Basic auth even for POST /api/pair.
    return catalog.resolve(owner) || { url: item.url }
  }

  function needsAuth() {
    return entries()
      .filter((entry) => entry.connected && entry.url && !state.upstream[entry.id])
      .map((entry) => entry.id)
  }

  function localBase(config) {
    const value = normalizeConfig(config).value
    return value.publicUrl || addressHint(value)
  }

  function baseFor(config) {
    const value = normalizeConfig(config).value
    const current = remote.status()
    return value.publicUrl || (current.state === "on" && current.url ? current.url : addressHint(value))
  }

  function remoteHost(config) {
    const host = String(config.host || "127.0.0.1")
    if (host === "0.0.0.0" || host === "::" || host === "[::]" || host === "::1" || host === "[::1]") return "127.0.0.1"
    if (host.includes(":") && !host.startsWith("[")) return `[${host}]`
    return host
  }

  function queueRemote(run) {
    const next = remoteQueue.then(run, run)
    remoteQueue = next.catch(() => {})
    return next
  }

  async function syncRemote() {
    return queueRemote(async () => {
      const config = getConfig()
      if (!config.enabled || !config.remoteEnabled || !bridge || !bridge.running) {
        if (remote.status().state !== "off") await remote.detach()
        return remote.status()
      }
      try {
        const output = await remote.attach({
          host: remoteHost(config),
          port: bridge.port,
          route: config.remoteRoute || "",
        })
        if (output && output.route && output.route !== getConfig().remoteRoute) {
          setConfig({ ...getConfig(), remoteRoute: output.route })
        }
      } catch (error) {
        log("warn", "bridge remote access failed", { error: errorMessage(error) })
      }
      changed()
      return remote.status()
    })
  }

  function detachRemote() {
    return queueRemote(async () => {
      await remote.detach()
      changed()
      return remote.status()
    })
  }

  function redeemFor(id, code) {
    const entry = entries().find((item) => item.id === id && item.url)
    if (!entry) return Promise.resolve(false)
    return redeemPairing({ url: entry.url }, code).then((token) => {
      if (!token) return false
      state.upstream = { ...state.upstream, [id]: { authorization: basicAuth(token), at: Date.now() } }
      void persist("upstream", state.upstream)
      return true
    })
  }

  function consumePending(code) {
    const record = pending.get(code)
    if (!record) return false
    pending.delete(code)
    return record.expiresAt > Date.now()
  }

  function pairingTarget(mode) {
    if (mode === "remote") {
      const current = remote.status()
      if (current.state !== "on" || !current.url) throw new Error(current.error || "Internet access is not ready yet. Try again.")
      return current.url
    }
    return localBase(getConfig())
  }

  async function pair(input = {}) {
    const mode = input.mode === "remote" ? "remote" : "local"
    for (const [key, record] of pending) {
      if (record.expiresAt <= Date.now()) pending.delete(key)
    }
    if (!getConfig().enabled) {
      setConfig({ ...getConfig(), enabled: true })
      await schedule()
    }
    if (mode === "remote") {
      setConfig({ ...getConfig(), remoteEnabled: true })
      await syncRemote()
    }
    if (!bridge || !bridge.running) throw new Error("The bridge is not running. Check the port in Advanced.")
    const base = String(pairingTarget(mode) || "").replace(/\/+$/, "")
    if (!base) throw new Error("The bridge has no reachable address.")
    let code = typeof input.code === "string" ? input.code : ""
    let expiresIn = Number(input.expiresIn)
    if (!code) {
      const endpoint = ownerEndpoint()
      if (!endpoint) throw new Error("The OpenCode server is not ready yet.")
      const issued = await issuePairing(endpoint)
      code = issued.code
      expiresIn = issued.expiresIn
    }
    try {
      await redeemFor(owner, code)
    } catch (error) {
      // The phone can still redeem the code through the bridge; upstream
      // sign-in stays visible as an error row until it succeeds.
      log("warn", "bridge pairing code redeem failed", { error: errorMessage(error) })
    }
    const expiresAt = Date.now() + (Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 300) * 1000
    pending.set(code, { expiresAt })
    changed()
    return {
      link: `${base}/auth/connect/${encodeURIComponent(code)}`,
      command: `opencode pair --url ${base}`,
      code,
      urls: [base],
      base,
      remote: mode === "remote",
      expiresAt,
    }
  }

  async function apply() {
    if (disposed) return
    const previous = bridge
    bridge = undefined
    if (previous) await previous.stop()

    const normalized = normalizeConfig(state.config)
    const config = normalized.value
    state.config = config
    state.configError = normalized.error || ""
    status = {
      state: "off",
      error: state.configError,
      baseUrl: baseFor(config),
      addresses: reachableAddresses(config),
      port: config.port,
    }
    if (!config.enabled) {
      if (remote.status().state !== "off") void detachRemote()
      changed()
      return
    }
    if (state.configError) {
      status.state = "error"
      if (remote.status().state !== "off") void detachRemote()
      changed()
      return
    }

    status.state = "starting"
    const instance = createBridge({
      resolveServer: (id) => catalog.resolve(id),
      servers: () => catalog.servers(),
      configServer: () => catalog.configServer(),
      redeem: async (code) => {
        if (consumePending(code)) return true
        return redeemFor(owner, code)
      },
      issuePairing: async () => {
        const endpoint = ownerEndpoint()
        if (!endpoint) throw new Error("The OpenCode server is not ready yet.")
        return issuePairing(endpoint)
      },
      devices,
      control,
      appVersion,
      baseUrl: () => baseFor(getConfig()),
      log,
    })
    bridge = instance
    try {
      const address = await instance.start({ host: config.host, port: config.port, basePath: normalized.basePath })
      status = {
        state: "running",
        error: "",
        baseUrl: baseFor(config),
        addresses: reachableAddresses(config),
        port: address.port,
      }
      if (config.remoteEnabled) void syncRemote()
      else if (remote.status().state !== "off") void detachRemote()
    } catch (error) {
      bridge = undefined
      try {
        await instance.stop()
      } catch {
        // The failed listener is already unusable.
      }
      status = {
        state: "error",
        error: errorMessage(error),
        baseUrl: baseFor(config),
        addresses: reachableAddresses(config),
        port: config.port,
      }
      if (remote.status().state !== "off") void detachRemote()
      log("error", "bridge could not listen", { error: errorMessage(error), host: config.host, port: config.port })
    }
    changed()
  }

  function schedule() {
    applying = applying.then(apply, apply)
    return applying
  }

  function snapshot() {
    const config = getConfig()
    const current = remote.status()
    return {
      config,
      status: {
        state: status.state,
        error: status.error,
        baseUrl: baseFor(config),
        addresses: reachableAddresses(config),
        port: bridge ? bridge.port : status.port,
      },
      servers: catalog ? catalog.snapshot() : [],
      devices: devices.list(),
      remote: { ...current },
      ownerKey: owner,
      ownerReady: Boolean(owner && entries().some((entry) => entry.id === owner && entry.url)),
      needsAuth: needsAuth(),
      adminToken: state.admin.token,
      bridgeVersion,
      appVersion,
    }
  }

  async function reportServers(input = {}) {
    const codes = Array.isArray(input.codes) ? input.codes : []
    for (const item of codes) {
      if (!item || typeof item.id !== "string" || typeof item.code !== "string") continue
      try {
        await redeemFor(item.id, item.code)
      } catch (error) {
        log("warn", "bridge upstream sign-in failed", { server: item.id, error: errorMessage(error) })
      }
    }
    if (typeof input.owner === "string") owner = input.owner
    if (Array.isArray(input.servers)) registry.report(input.servers)
    changed()
    return snapshot()
  }

  async function setEnabled(enabled) {
    setConfig({ ...getConfig(), enabled: Boolean(enabled) })
    await schedule()
    return snapshot()
  }

  async function setRemote(enabled) {
    setConfig({ ...getConfig(), remoteEnabled: Boolean(enabled) })
    if (enabled) await syncRemote()
    else await detachRemote()
    return snapshot()
  }

  async function setNetwork(input = {}) {
    if (input.port !== undefined) {
      const port = Number(input.port)
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Use a port between 1 and 65535.")
    }
    const normalized = normalizeConfig({
      ...getConfig(),
      host: input.host,
      port: input.port,
      publicUrl: input.publicUrl,
    })
    if (normalized.error) throw new Error(normalized.error)
    setConfig(normalized.value)
    await schedule()
    return snapshot()
  }

  async function setHidden(ids) {
    registry.setHidden(ids)
    if (bridge) bridge.notifyChanged()
    changed()
    return snapshot()
  }

  async function setConfigServer(id) {
    registry.setConfigServer(id)
    if (bridge) bridge.notifyChanged()
    changed()
    return snapshot()
  }

  async function revokeDevice(id) {
    if (bridge) bridge.revokeDevice(id)
    else devices.revoke(id)
    changed()
    return snapshot()
  }

  function createDevice(name) {
    const result = devices.create(String(name || "TUI"))
    changed()
    return { token: result.token, id: result.device.id }
  }

  async function load() {
    const read = async (key) => {
      try {
        return await storage.get(key)
      } catch (error) {
        log("warn", "bridge storage read failed", { key, error: errorMessage(error) })
        return undefined
      }
    }
    const config = await read("config")
    const normalized = normalizeConfig(config || DEFAULT_CONFIG)
    state.config = normalized.value
    state.configError = normalized.error || ""
    state.devices = devicesOf(await read("devices"))
    state.sources = sourcesOf(await read("sources"))
    const admin = await read("admin")
    state.admin = { token: admin && typeof admin.token === "string" && admin.token ? admin.token : randomId("adm_", 32) }
    if (!admin || !admin.token) await persist("admin", state.admin)
    state.upstream = upstreamOf(await read("upstream"))
  }

  async function start() {
    if (registry) return
    await load()
    registry = createServerRegistry({
      getConfig,
      setConfig,
      onChange: () => {
        if (bridge) bridge.notifyChanged()
        changed()
      },
    })
    catalog = createCatalog({
      hidden: () => getConfig().hiddenServers,
      configServer: () => getConfig().configServer,
      log,
      sources: [
        {
          id: "desktop",
          name: "OpenCode",
          entries: () =>
            entries()
              .filter((item) => item.url)
              .map((item) => ({
                id: item.id,
                name: item.name,
                url: item.url,
                headers: state.upstream[item.id] ? { authorization: state.upstream[item.id].authorization } : undefined,
                connected: item.connected,
                builtin: item.builtin,
                local: item.local,
              })),
        },
        { id: "tui", name: "TUI", entries: () => manualEntries(readSource("tui")) },
        { id: "web", name: "Web", entries: () => manualEntries(readSource("web")) },
      ],
    })
    control = createControlPlane({
      adminToken: () => state.admin.token,
      readSource,
      writeSource,
      snapshot: () => catalog.snapshot(),
      baseUrl: () => baseFor(getConfig()),
      version: bridgeVersion,
      pair: () => pair({ mode: remote.status().state === "on" ? "remote" : "local" }),
      log,
      onChange: () => {
        if (bridge) bridge.notifyChanged()
        changed()
      },
    })
    status = { ...status, port: getConfig().port, baseUrl: baseFor(getConfig()), addresses: reachableAddresses(getConfig()) }
    if (getConfig().enabled) await schedule()
    if (getConfig().remoteEnabled) void syncRemote()
    timer = setInterval(() => {
      if (disposed) return
      const config = getConfig()
      if (!config.enabled || !config.remoteEnabled || !bridge || !bridge.running) return
      const current = remote.status()
      if (current.state === "on") return
      void syncRemote()
    }, RETRY_MS)
    timer.unref?.()
  }

  async function stop() {
    disposed = true
    if (timer) clearInterval(timer)
    timer = undefined
    const current = bridge
    bridge = undefined
    if (current) await current.stop()
    try {
      await remote.detach()
    } catch {
      // The server part closes the route when it unloads anyway.
    }
    await applying.catch(() => {})
    await writes.catch(() => {})
  }

  function remoteAttach(input) {
    return queueRemote(async () => {
      const output = await remote.attach(input || {})
      changed()
      return output
    })
  }

  function remoteDetach() {
    return queueRemote(async () => {
      await remote.detach()
      changed()
      return { ok: true }
    })
  }

  return {
    start,
    stop,
    snapshot,
    reportServers,
    setEnabled,
    setRemote,
    setNetwork,
    setHidden,
    setConfigServer,
    revokeDevice,
    createDevice,
    pair,
    attachRemote: remoteAttach,
    detachRemote: remoteDetach,
    remoteStatus: () => remote.status(),
  }
}

module.exports = { createManager, memoryStorage }
