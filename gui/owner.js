"use strict"

// The server the bridge RPC and pairing go to: the app's own server when the
// window lists it, else the current one, else the first ready one.
function ownerKey(Servers) {
  const list = Servers.List() || []
  if (list.some((item) => item.key === "local")) return "local"
  const current = Servers.Current()
  if (current) return current
  const ready = list.find((item) => item.state === "ready") || list[0]
  return ready ? ready.key : undefined
}

module.exports = { ownerKey }
