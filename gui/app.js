"use strict"

const plugin = require("@opencode/plugin")
const { ownerKey } = require("./owner.js")

const RPC_ID = "desktop-bridge.bridge"

module.exports = plugin.defineApp((ctx) => {
  const services = ctx.services
  const Servers = services.Servers
  const Server = services.Server

  let connection
  let running = false
  let disposed = false

  async function call(method, input) {
    const key = ownerKey(Servers)
    if (!key) return undefined
    const response = await Server.RpcAsync(RPC_ID, method, input || {}, { server: key })
    if (!response || !response.ok) return undefined
    return response.json ? response.json.output : undefined
  }

  function servers() {
    return (Servers.List() || []).map((item) => {
      const endpoint = Servers.Endpoint(item.key)
      return {
        id: item.key,
        name: item.name,
        url: endpoint && endpoint.url ? endpoint.url : "",
        connected: item.state === "ready" || item.state === "starting",
        builtin: item.key === "local",
        local: Boolean(item.isLocal),
      }
    })
  }

  // The server part cannot see the app's servers, so it gets only their keys
  // and URLs. A server without a bridge-owned credential gets one pairing code
  // to sign in; the code is redeemed by the server part, never shown here.
  async function report() {
    if (disposed || running) return
    running = true
    try {
      let needs = []
      for (let round = 0; round < 2; round += 1) {
        const codes = []
        for (const id of needs) {
          try {
            const issued = await Server.PairAsync({ server: id })
            if (issued && issued.code) codes.push({ id, code: issued.code, expiresIn: issued.expiresIn })
          } catch {
            // A server that cannot issue a code stays in the error row.
          }
        }
        const snapshot = await call("reportServers", { servers: servers(), owner: ownerKey(Servers), codes })
        needs = snapshot && Array.isArray(snapshot.needsAuth) ? snapshot.needsAuth : []
        if (!needs.length) break
      }
    } catch {
      // The owner server may not be listed yet; Servers.Changed retries.
    } finally {
      running = false
    }
  }

  connection = Servers.Changed.Connect(() => {
    void report()
  })
  void report()

  ctx.Disposing.Connect(() => {
    disposed = true
    if (connection) connection.Disconnect()
  })
})
