"use strict"

const test = require("node:test")
const assert = require("node:assert/strict")
const { readFileSync } = require("node:fs")
const path = require("node:path")

const gui = path.join(__dirname, "..", "gui")

function loadGui(entry, provide) {
  const cache = new Map()
  function load(file) {
    const resolved = path.resolve(gui, file)
    const key = resolved.endsWith(".js") ? resolved : `${resolved}.js`
    if (cache.has(key)) return cache.get(key).exports
    const module = { exports: {} }
    cache.set(key, module)
    const source = readFileSync(key, "utf8")
    const localRequire = (id) => {
      if (id.startsWith("./") || id.startsWith("../")) return load(path.resolve(path.dirname(key), id))
      return provide(id)
    }
    new Function("require", "module", "exports", source)(localRequire, module, module.exports)
    return module.exports
  }
  return load(entry)
}

function signal() {
  const listeners = new Set()
  return {
    Connect(callback) {
      listeners.add(callback)
      return {
        Connected: true,
        Disconnect() {
          listeners.delete(callback)
        },
      }
    },
    Once(callback) {
      const connection = this.Connect((...args) => {
        connection.Disconnect()
        callback(...args)
      })
      return connection
    },
    fire(...args) {
      for (const callback of [...listeners]) callback(...args)
    },
  }
}

function scriptSignal() {
  const base = signal()
  let version = 0
  return {
    ...base,
    Fire(...args) {
      version += 1
      base.fire(...args)
    },
    Version: () => version,
  }
}

function editor(initial) {
  let text = initial || ""
  return {
    Text: () => text,
    SetText(next) {
      text = String(next)
    },
    Version: () => 0,
    Focused: () => false,
    Focus() {},
    Blur() {},
    SelectAll() {},
    Selection: () => ({ start: 0, stop: 0 }),
    SetSelection() {},
    SelectionUtf16: () => ({ start: 0, stop: 0 }),
    SetSelectionUtf16: () => false,
    Insert(value) {
      text += value
    },
    Undo() {},
    Redo() {},
    Changed: signal(),
    Submitted: signal(),
    FocusChanged: signal(),
    KeyPressed: signal(),
  }
}

function memoryStore(initial) {
  let value = initial
  let version = 0
  return {
    Get: () => value,
    Set(next) {
      value = next
      version += 1
    },
    Version: () => version,
    Changed: signal(),
  }
}

function uiNode(type, props, children) {
  return { type, props: props || {}, children: (children || []).flat().filter((child) => child !== null && child !== undefined && child !== false) }
}

function createUi() {
  const fill = (content, args) => {
    let value = String(content)
    args.forEach((arg, index) => {
      value = value.split(`{${index + 1}}`).join(String(arg))
    })
    return value
  }
  const leaf = (type) => (props) => uiNode(type, props)
  const stack = (type) => (props, children) => uiNode(type, props, children || [])
  return {
    box: stack("box"),
    row: stack("row"),
    col: stack("col"),
    frame: stack("frame"),
    spacer: (props) => uiNode("spacer", props),
    divider: (props) => uiNode("divider", props),
    text: (content, props, ...args) => uiNode("text", { ...(props || {}), content: fill(content, args) }),
    rich: (items, props) => uiNode("rich", { ...(props || {}), items }),
    icon: (name, props) => uiNode("icon", { ...(props || {}), name }),
    image: leaf("image"),
    metric: leaf("metric"),
    shimmer: (content, props) => uiNode("shimmer", { ...(props || {}), content }),
    keybind: leaf("keybind"),
    button: (props) => uiNode("button", props),
    iconButton: (props) => uiNode("iconButton", props),
    switch: (props) => uiNode("switch", props),
    checkbox: (props) => uiNode("checkbox", props),
    radio: leaf("radio"),
    field: (props) => uiNode("field", props),
    listbox: stack("listbox"),
    option: stack("option"),
    select: (props) => uiNode("select", props),
    segmented: leaf("segmented"),
    loader: leaf("loader"),
    progressCircle: leaf("progressCircle"),
    progressBar: leaf("progressBar"),
    tabs: leaf("tabs"),
    collapsible: stack("collapsible"),
    slider: leaf("slider"),
    table: leaf("table"),
    tree: leaf("tree"),
    chart: leaf("chart"),
    serverIndicator: leaf("serverIndicator"),
    pill: (props) => uiNode("pill", props),
    badge: (props) => uiNode("badge", props),
    settingsRow: (props, control) => uiNode("settingsRow", props, [control]),
    settingsList: (props, rows) => uiNode("settingsList", props, rows),
    flyoutRow: leaf("flyoutRow"),
    dialogHeader: leaf("dialogHeader"),
    tooltip: stack("tooltip"),
    dragItem: stack("dragItem"),
    dropZone: stack("dropZone"),
    splitPane: stack("splitPane"),
    code: (props) => uiNode("code", props),
    markdown: (props) => uiNode("markdown", props),
    virtualList: (props) => uiNode("virtualList", props),
    terminalSurface: (props) => uiNode("terminalSurface", props),
    terminalTabLabel: (props) => uiNode("terminalTabLabel", props),
    browserSurface: (props) => uiNode("browserSurface", props),
    codeView: (props) => uiNode("codeView", props),
    diffView: stack("diffView"),
    fileTree: (props) => uiNode("fileTree", props),
    panelSidebar: stack("panelSidebar"),
    openInButton: (props) => uiNode("openInButton", props),
    officePages: (props) => uiNode("officePages", props),
    officeSheet: (props) => uiNode("officeSheet", props),
    genUi: (props) => uiNode("genUi", props),
    embed: (props) => uiNode("embed", props),
    perfChart: (props) => uiNode("perfChart", props),
    hex: (color) => color,
    each: (items, key, version, build) => items.map((item, index) => build(item, index)),
    h: () => undefined,
    Fragment: Symbol("fragment"),
  }
}

function walk(node, visit) {
  if (!node || typeof node !== "object") return
  visit(node)
  for (const child of node.children || []) walk(child, visit)
}

function findByText(root, text) {
  let found
  walk(root, (node) => {
    if (found) return
    if (node.type === "text" && node.props.content === text) found = node
    else if (node.type === "button" && node.props.text === text) found = node
    else if (node.type === "settingsRow" && node.props.title === text) found = node
  })
  return found
}

function findType(root, type) {
  let found
  walk(root, (node) => {
    if (!found && node.type === type) found = node
  })
  return found
}

function findWhere(root, predicate) {
  let found
  walk(root, (node) => {
    if (!found && predicate(node)) found = node
  })
  return found
}

function view() {
  return { dark: true, reducedMotion: false, Memo: (key, version, build) => build(), Handler: (callback) => callback }
}

function i18n() {
  return {
    T: (key) => key,
    Has: () => false,
    Locale: () => ({ id: "en", name: "English", direction: "ltr" }),
    Direction: () => "ltr",
    Plural: () => "other",
    Number: (value) => String(value),
    Date: (value) => new Date(value).toISOString().slice(0, 10),
    RelativeTime: (value, unit) => `${value} ${unit}`,
    RelativeDay: () => null,
    List: (items) => items.join(", "),
    Changed: signal(),
  }
}

function createWindowContext(overrides = {}) {
  const registrations = []
  const services = {
    Servers: {
      List: () => [
        { key: "local", name: "Desktop", state: "ready", isLocal: true, current: true },
        { key: "acme:build", name: "Build", state: "ready", isLocal: false, current: false },
      ],
      Current: () => "local",
      Endpoint: (key) => ({ key, url: key === "local" ? "http://127.0.0.1:49374" : "http://192.168.1.20:4096", sameMachine: key === "local" }),
      Changed: signal(),
    },
    Server: {
      RpcAsync: async () => ({ ok: true, status: 200, json: { output: {} }, text: "" }),
      PairAsync: async () => ({ code: "code-1", expiresIn: 300 }),
      OnEvent: () => signal(),
    },
    Layout: { OpenSettings() {} },
    System: { CopyText() {} },
    Qr: { Encode: (text) => ({ size: 1, modules: [true], icon: `qr:${text}` }) },
    App: { Platform: "macos", Version: "2.6.6", Channel: "prod" },
    I18n: i18n(),
    Http: { FetchAsync: async () => ({ ok: true, status: 200, headers: {}, text: "", json: {} }) },
    Store: { Value: (name, initial) => memoryStore(initial) },
    ...(overrides.services || {}),
  }
  const ctx = {
    id: "desktop-bridge",
    half: "window",
    contract: "1.22",
    options: {},
    services,
    GetService: (name) => services[name],
    CreateSignal: scriptSignal,
    CreateEditor: editor,
    AddSettingsPage: (spec) => {
      registrations.push({ kind: "page", spec })
      return { Withdraw() {}, Refresh() {} }
    },
    AddCommand: (spec) => {
      registrations.push({ kind: "command", spec })
      return { Withdraw() {}, Refresh() {} }
    },
    Disposing: signal(),
    FocusChanged: signal(),
  }
  return { ctx, registrations, services }
}

function createAppContext(overrides = {}) {
  const services = {
    Servers: {
      List: () => [
        { key: "local", name: "Desktop", state: "ready", isLocal: true },
        { key: "acme:build", name: "Build", state: "ready", isLocal: false },
      ],
      Current: () => "local",
      Endpoint: (key) => ({ key, url: key === "local" ? "http://127.0.0.1:49374" : "http://192.168.1.20:4096", sameMachine: key === "local" }),
      Changed: signal(),
    },
    Server: {
      RpcAsync: async () => ({ ok: true, status: 200, json: { output: { needsAuth: [] } }, text: "" }),
      PairAsync: async () => ({ code: "code-1", expiresIn: 300 }),
    },
    App: { Platform: "macos", Version: "2.6.6", Channel: "prod" },
    ...(overrides.services || {}),
  }
  const ctx = {
    id: "desktop-bridge",
    half: "app",
    contract: "1.22",
    options: {},
    services,
    GetService: (name) => services[name],
    Disposing: signal(),
  }
  return { ctx, services }
}

function fakePlugin() {
  return {
    contract: "1.22",
    defineWindow: (setup) => ({ half: "window", setup }),
    defineApp: (setup) => ({ half: "app", setup }),
  }
}

test("the window half renders the native page and drives the bridge RPC", async (t) => {
  const snapshot = {
    config: { enabled: true, host: "127.0.0.1", port: 47821, publicUrl: "", hiddenServers: [], configServer: "local", remoteEnabled: false, remoteRoute: "" },
    status: { state: "running", error: "", baseUrl: "http://127.0.0.1:47821", addresses: ["http://127.0.0.1:47821"], port: 47821 },
    servers: [
      { id: "local", name: "Desktop", connected: true, builtin: true, local: true, source: "desktop", exposed: true, configServer: true },
      { id: "acme:build", name: "Build", connected: true, builtin: false, local: false, source: "desktop", exposed: false, configServer: false },
    ],
    devices: [{ id: "dev_1", name: "Phone", createdAt: Date.now() - 60000, lastSeenAt: Date.now(), expiresAt: Date.now() + 86400000 }],
    remote: { state: "off", url: "", error: "" },
    ownerKey: "local",
    ownerReady: true,
    needsAuth: [],
    adminToken: "adm_test",
    bridgeVersion: "0.3.1",
    appVersion: "2.6.6",
  }
  const calls = []
  const context = createWindowContext({
    services: {
      Server: {
        RpcAsync: async (rpcId, method, input, options) => {
          calls.push({ rpcId, method, input, options })
          if (method === "pair") {
            return {
              ok: true,
              status: 200,
              json: { output: { link: "http://127.0.0.1:47821/auth/connect/code-1", command: "opencode pair --url http://127.0.0.1:47821", code: "code-1", urls: ["http://127.0.0.1:47821"], base: "http://127.0.0.1:47821", remote: false, expiresAt: Date.now() + 300000 } },
              text: "",
            }
          }
          return { ok: true, status: 200, json: { output: snapshot }, text: "" }
        },
        PairAsync: async () => ({ code: "code-1", expiresIn: 300 }),
        OnEvent: () => signal(),
      },
      System: { CopyText: (value) => calls.push({ method: "copy", value }) },
    },
  })
  const definition = loadGui("init.js", (id) => {
    if (id === "@opencode/plugin") return fakePlugin()
    if (id === "@opencode/ui") return createUi()
    throw new Error(`unexpected require ${id}`)
  })
  definition.setup(context.ctx)
  t.after(() => context.ctx.Disposing.fire())
  await new Promise((resolve) => setImmediate(resolve))

  const page = context.registrations.find((entry) => entry.kind === "page").spec
  assert.equal(page.id, "desktop-bridge")
  const rendered = page.render(view(), {})
  assert.ok(findByText(rendered, "Pair over the internet"), "remote pairing button")
  assert.ok(findByText(rendered, "Pair on this network"), "local pairing button")
  assert.ok(findByText(rendered, "Desktop"), "server row")

  const pairRemote = findByText(rendered, "Pair over the internet")
  await pairRemote.props.onPress()
  const pairCall = calls.find((call) => call.method === "pair")
  assert.ok(pairCall, "pair RPC")
  assert.deepEqual(pairCall.input, { mode: "remote", code: "code-1", expiresIn: 300 })
  assert.equal(pairCall.options.server, "local")
  assert.equal(pairCall.rpcId, "desktop-bridge.bridge")

  const enable = findWhere(rendered, (node) => node.type === "switch")
  enable.props.onChange({ checked: false })
  await new Promise((resolve) => setImmediate(resolve))
  assert.ok(calls.some((call) => call.method === "setEnabled" && call.input.enabled === false))

  const command = context.registrations.find((entry) => entry.kind === "command").spec
  assert.equal(command.id, "open")
})

test("the window half keeps the admin web page on the web platform", async (t) => {
  const requests = []
  const context = createWindowContext({
    services: {
      App: { Platform: "web", Version: "2.6.6", Channel: "prod" },
      Store: { Value: (name, initial) => memoryStore({ url: "http://127.0.0.1:47821", token: "adm_test" }) },
      Http: {
        FetchAsync: async (request) => {
          requests.push(request)
          return { ok: true, status: 200, headers: {}, text: "", json: { data: [{ id: "sidecar" }] } }
        },
      },
    },
  })
  const definition = loadGui("init.js", (id) => {
    if (id === "@opencode/plugin") return fakePlugin()
    if (id === "@opencode/ui") return createUi()
    throw new Error(`unexpected require ${id}`)
  })
  definition.setup(context.ctx)
  t.after(() => context.ctx.Disposing.fire())
  await new Promise((resolve) => setImmediate(resolve))
  const page = context.registrations.find((entry) => entry.kind === "page").spec
  const rendered = page.render(view(), {})
  const sync = findByText(rendered, "Sync this browser's servers")
  assert.ok(sync, "sync button")
  await sync.props.onPress()
  assert.equal(requests.length, 1)
  assert.match(requests[0].url, /\/bridge\/v1\/admin\/servers\/web$/)
  assert.equal(requests[0].headers.authorization, "Bearer adm_test")
  assert.deepEqual(JSON.parse(requests[0].body).servers, [
    { name: "Desktop", url: "http://127.0.0.1:49374" },
    { name: "Build", url: "http://192.168.1.20:4096" },
  ])
})

test("the app half reports servers and signs in the ones the bridge cannot reach", async () => {
  const reports = []
  const pairRequests = []
  let round = 0
  const context = createAppContext({
    services: {
      Server: {
        RpcAsync: async (rpcId, method, input, options) => {
          reports.push({ rpcId, method, input, options })
          round += 1
          return {
            ok: true,
            status: 200,
            json: { output: { needsAuth: round === 1 ? ["acme:build"] : [] } },
            text: "",
          }
        },
        PairAsync: async (options) => {
          pairRequests.push(options)
          return { code: "code-2", expiresIn: 300 }
        },
      },
    },
  })
  const definition = loadGui("app.js", (id) => {
    if (id === "@opencode/plugin") return fakePlugin()
    if (id === "@opencode/ui") return createUi()
    throw new Error(`unexpected require ${id}`)
  })
  definition.setup(context.ctx)
  for (let index = 0; index < 8; index += 1) await new Promise((resolve) => setImmediate(resolve))

  assert.equal(reports.length, 2)
  assert.equal(reports[0].method, "reportServers")
  assert.equal(reports[0].options.server, "local")
  assert.deepEqual(reports[0].input.servers.map((server) => server.id), ["local", "acme:build"])
  assert.equal(reports[0].input.servers[0].url, "http://127.0.0.1:49374")
  assert.equal(reports[0].input.owner, "local")
  assert.deepEqual(pairRequests, [{ server: "acme:build" }])
  assert.deepEqual(reports[1].input.codes, [{ id: "acme:build", code: "code-2", expiresIn: 300 }])
})
