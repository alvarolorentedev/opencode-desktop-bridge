const object = (properties, required) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
})
const text = { type: "string" }
const number = { type: "number" }
const boolean = { type: "boolean" }
const array = (items) => ({ type: "array", items })

const Config = object(
  {
    enabled: boolean,
    host: text,
    port: number,
    publicUrl: text,
    hiddenServers: array(text),
    configServer: text,
    remoteEnabled: boolean,
    remoteRoute: text,
  },
  ["enabled", "host", "port", "publicUrl", "hiddenServers", "configServer", "remoteEnabled", "remoteRoute"],
)

const Server = object(
  {
    id: text,
    name: text,
    connected: boolean,
    builtin: boolean,
    local: boolean,
    source: text,
    exposed: boolean,
    configServer: boolean,
  },
  ["id", "name", "connected", "builtin", "local", "source", "exposed", "configServer"],
)

const Device = object(
  { id: text, name: text, createdAt: number, lastSeenAt: number, expiresAt: number },
  ["id", "name", "createdAt", "lastSeenAt", "expiresAt"],
)

const Status = object(
  { state: text, error: text, baseUrl: text, addresses: array(text), port: number },
  ["state", "error", "baseUrl", "addresses", "port"],
)

const Remote = object({ state: text, url: text, error: text }, ["state", "url", "error"])

const Snapshot = object(
  {
    config: Config,
    status: Status,
    servers: array(Server),
    devices: array(Device),
    remote: Remote,
    ownerKey: text,
    ownerReady: boolean,
    needsAuth: array(text),
    adminToken: text,
    bridgeVersion: text,
    appVersion: text,
  },
  ["config", "status", "servers", "devices", "remote", "ownerKey", "ownerReady", "needsAuth", "adminToken", "bridgeVersion", "appVersion"],
)

const ReportedServer = object(
  {
    id: text,
    name: text,
    url: text,
    connected: boolean,
    builtin: boolean,
    local: boolean,
  },
  ["id"],
)

const PairingCode = object({ id: text, code: text, expiresIn: number }, ["id", "code"])

const Network = object({ host: text, port: number, publicUrl: text }, ["host", "port", "publicUrl"])

const Pairing = object(
  { link: text, command: text, code: text, urls: array(text), base: text, remote: boolean, expiresAt: number },
  ["link", "command", "code", "urls", "base", "remote", "expiresAt"],
)

const PairInput = object({ mode: { type: "string", enum: ["local", "remote"] }, code: text, expiresIn: number }, ["mode"])

const Token = object({ token: text, id: text }, ["token", "id"])

export const Bridge = {
  id: "desktop-bridge.bridge",
  methods: {
    snapshot: { input: object({}, []), output: Snapshot },
    reportServers: { input: object({ servers: array(ReportedServer), owner: text, codes: array(PairingCode) }, []), output: Snapshot },
    setEnabled: { input: object({ enabled: boolean }, ["enabled"]), output: Snapshot },
    setRemote: { input: object({ enabled: boolean }, ["enabled"]), output: Snapshot },
    setNetwork: { input: Network, output: Snapshot },
    setHidden: { input: object({ ids: array(text) }, ["ids"]), output: Snapshot },
    setConfigServer: { input: object({ id: text }, ["id"]), output: Snapshot },
    revokeDevice: { input: object({ id: text }, ["id"]), output: Snapshot },
    createDevice: { input: object({ name: text }, []), output: Token },
    pair: { input: PairInput, output: Pairing },
  },
  events: {
    changed: { schema: object({}, []) },
  },
}

export const BridgeRemote = {
  id: "desktop-bridge.remote",
  methods: {
    attach: {
      input: object({ host: text, port: number, route: text }, ["host", "port", "route"]),
      output: object({ url: text, route: text }, ["url", "route"]),
    },
    detach: {
      input: object({}, []),
      output: object({ ok: boolean }, ["ok"]),
    },
    status: {
      input: object({}, []),
      output: Remote,
    },
  },
  events: {},
}

export function createHandlers(manager) {
  return {
    snapshot: () => manager.snapshot(),
    reportServers: (input) => manager.reportServers(input || {}),
    setEnabled: ({ enabled }) => manager.setEnabled(enabled),
    setRemote: ({ enabled }) => manager.setRemote(enabled),
    setNetwork: (input) => manager.setNetwork(input),
    setHidden: ({ ids }) => manager.setHidden(ids),
    setConfigServer: ({ id }) => manager.setConfigServer(id),
    revokeDevice: ({ id }) => manager.revokeDevice(id),
    createDevice: ({ name }) => manager.createDevice(name),
    pair: (input) => manager.pair(input),
  }
}

export function createRemoteHandlers(manager) {
  return {
    attach: (input) => manager.attachRemote(input),
    detach: async () => {
      await manager.detachRemote()
      return { ok: true }
    },
    status: () => manager.remoteStatus(),
  }
}
