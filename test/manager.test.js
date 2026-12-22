"use strict"

const test = require("node:test")
const assert = require("node:assert/strict")
const net = require("node:net")
const { createManager, memoryStorage } = require("../src/core/manager.js")
const { listen, close, createUpstream, request, basic } = require("./helpers.js")

async function freePort() {
  const server = net.createServer()
  const port = await listen(server)
  await close(server)
  return port
}

function fakeRemote() {
  const state = { status: { state: "off", url: "", error: "" }, attached: [], detached: 0 }
  return {
    state,
    attach: async (input) => {
      state.attached.push(input)
      state.status = { state: "on", url: `https://${input.route || "bridge-test"}.tunnel.test`, error: "" }
      return { url: state.status.url, route: input.route || "bridge-test" }
    },
    detach: async () => {
      state.detached += 1
      state.status = { state: "off", url: "", error: "" }
    },
    status: () => ({ ...state.status }),
  }
}

test("the server-part manager runs the bridge, signs upstreams in and pairs devices", async (t) => {
  const upstream = createUpstream("a", { password: "secret" })
  const upstreamPort = await listen(upstream.server)
  const port = await freePort()
  const storage = memoryStorage()
  const remote = fakeRemote()
  const changes = []
  const manager = createManager({
    storage,
    remote,
    appVersion: "2.6.6",
    bridgeVersion: "0.3.1",
    onChange: () => changes.push(Date.now()),
  })
  await manager.start()
  t.after(async () => {
    await manager.stop()
    await close(upstream.server)
  })

  let snapshot = manager.snapshot()
  assert.equal(snapshot.status.state, "off")
  assert.equal(snapshot.bridgeVersion, "0.3.1")
  assert.equal(snapshot.appVersion, "2.6.6")
  assert.match(snapshot.adminToken, /^adm_/)

  snapshot = await manager.setNetwork({ host: "127.0.0.1", port })
  assert.equal(snapshot.config.port, port)
  snapshot = await manager.setEnabled(true)
  assert.equal(snapshot.status.state, "running")
  assert.equal(snapshot.status.port, port)

  const info = await request(port, "/api/info")
  assert.equal(info.status, 401)

  const serverUrl = `http://127.0.0.1:${upstreamPort}`
  snapshot = await manager.reportServers({
    owner: "a",
    servers: [{ id: "a", name: "A", url: serverUrl, connected: true, builtin: false, local: false }],
  })
  assert.deepEqual(snapshot.servers.map((server) => server.id), ["a"])
  assert.equal(snapshot.ownerReady, true)
  assert.deepEqual(snapshot.needsAuth, ["a"])

  snapshot = await manager.reportServers({ codes: [{ id: "a", code: "code-a" }] })
  assert.deepEqual(snapshot.needsAuth, [])
  assert.ok(upstream.calls.some((call) => call.path === "/auth/connect/code-a"))

  const pairing = await manager.pair({ mode: "local", code: "code-b", expiresIn: 300 })
  assert.equal(pairing.remote, false)
  assert.match(pairing.link, new RegExp(`^http://127\\.0\\.0\\.1:${port}/auth/connect/code-b$`))
  assert.equal(pairing.command, `opencode pair --url http://127.0.0.1:${port}`)
  assert.deepEqual(pairing.urls, [`http://127.0.0.1:${port}`])

  const redeemed = await request(port, "/auth/connect/code-b")
  assert.equal(redeemed.status, 200)
  assert.match(redeemed.body.token, /^brg1_/)
  const device = redeemed.body.token

  const reused = await request(port, "/auth/connect/code-b")
  assert.equal(reused.status, 401)

  const projects = await request(port, "/api/project", { headers: { authorization: basic(device) } })
  assert.equal(projects.status, 200)
  assert.deepEqual(projects.body.map((project) => project.id), ["pa"])
  const proxied = upstream.calls.filter((call) => call.path === "/api/project").at(-1)
  assert.equal(proxied.authorization, basic("native-code-b"))

  snapshot = await manager.setConfigServer("a")
  assert.equal(snapshot.config.configServer, "a")

  snapshot = await manager.setHidden(["a"])
  assert.equal(snapshot.servers[0].exposed, false)
  const hidden = await request(port, "/api/project", { headers: { authorization: basic(device) } })
  assert.equal(hidden.status, 200)
  assert.deepEqual(hidden.body, [])
  await manager.setHidden([])

  const admin = await request(port, "/bridge/v1/admin/pair", {
    method: "POST",
    headers: { authorization: `Bearer ${snapshot.adminToken}` },
  })
  assert.equal(admin.status, 200)
  assert.match(admin.body.link, /\/auth\/connect\//)
  // The owner's stored upstream credential authenticates the code issuance.
  const issued = upstream.calls.filter((call) => call.path === "/api/pair").at(-1)
  assert.equal(issued.authorization, basic("native-code-b"))

  const created = manager.createDevice("TUI")
  assert.match(created.token, /^brg1_/)
  assert.ok(manager.snapshot().devices.some((item) => item.id === created.id))

  const paired = manager.snapshot().devices.find((item) => item.id !== created.id)
  snapshot = await manager.revokeDevice(paired.id)
  assert.equal(snapshot.devices.some((item) => item.id === paired.id), false)
  const rejected = await request(port, "/api/info", { headers: { authorization: basic(device) } })
  assert.equal(rejected.status, 401)

  snapshot = await manager.setRemote(true)
  assert.equal(snapshot.remote.state, "on")
  assert.equal(snapshot.config.remoteEnabled, true)
  assert.equal(remote.state.attached.length, 1)
  assert.equal(remote.state.attached[0].port, port)
  snapshot = await manager.setRemote(false)
  assert.equal(snapshot.remote.state, "off")
  assert.equal(snapshot.config.remoteEnabled, false)

  const nextPort = await freePort()
  snapshot = await manager.setNetwork({ host: "127.0.0.1", port: nextPort, publicUrl: "" })
  assert.equal(snapshot.status.port, nextPort)
  const moved = await request(nextPort, "/api/info", { headers: { authorization: basic(created.token) } })
  assert.equal(moved.status, 200)

  await manager.setEnabled(false)
  assert.equal(manager.snapshot().status.state, "off")
  assert.ok(changes.length > 0)
})

test("the manager restores its persisted configuration", async (t) => {
  const port = await freePort()
  const storage = memoryStorage()
  const first = createManager({ storage, remote: fakeRemote() })
  await first.start()
  await first.setNetwork({ host: "127.0.0.1", port })
  await first.setEnabled(true)
  const token = first.createDevice("Phone")
  await first.stop()

  const second = createManager({ storage, remote: fakeRemote() })
  await second.start()
  t.after(() => second.stop())
  const snapshot = second.snapshot()
  assert.equal(snapshot.config.enabled, true)
  assert.equal(snapshot.config.port, port)
  assert.equal(snapshot.status.state, "running")
  assert.equal(snapshot.devices.length, 1)
  assert.equal(snapshot.devices[0].id, token.id)
  assert.equal(snapshot.adminToken, (await storage.get("admin")).token)
})
