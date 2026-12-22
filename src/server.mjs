import { createRequire } from "node:module"
import { Plugin } from "@opencode/plugin"
import { createRemote } from "./core/remote.mjs"
import { createManager } from "./core/manager.js"
import { Bridge, BridgeRemote, createHandlers, createRemoteHandlers } from "./server-rpc.mjs"

const require = createRequire(import.meta.url)
const pkg = require("../package.json")

function makeLog(context) {
  return (level, message, data) => {
    try {
      if (context.log && typeof context.log.write === "function") {
        context.log.write(level, `bridge: ${message}`, data)
        return
      }
      if (level === "error") console.error(`bridge: ${message}`, data || "")
      else if (level === "warn") console.warn(`bridge: ${message}`, data || "")
    } catch {
      // Logging must never take the bridge down.
    }
  }
}

export default Plugin.define({
  id: "@alvarolorentedev/opencode-desktop-bridge",
  async setup(context) {
    const log = makeLog(context)
    const remote = createRemote({
      createClient: async () => {
        const { create } = await import("@opentunnel/client/promise")
        return create()
      },
      log,
    })

    let bridgeRegistration
    let remoteRegistration
    const onChange = () => {
      if (!bridgeRegistration) return
      Promise.resolve(bridgeRegistration.events.emit("changed", {})).catch(() => {})
    }

    const manager = createManager({
      storage: context.storage,
      log,
      appVersion: context.app && context.app.version ? context.app.version : "0.0.0",
      bridgeVersion: pkg.version,
      remote,
      onChange,
    })

    await manager.start()
    bridgeRegistration = await context.rpc.register(Bridge, createHandlers(manager))
    remoteRegistration = await context.rpc.register(BridgeRemote, createRemoteHandlers(manager))

    return async () => {
      if (bridgeRegistration) await bridgeRegistration.dispose()
      if (remoteRegistration) await remoteRegistration.dispose()
      await manager.stop()
    }
  },
})
