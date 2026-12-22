"use strict"

// The servers reported by the GUI. The catalog decides exposure, the
// configuration server and deduplication across GUI, TUI and web sources.
function createServerRegistry(options) {
  const getConfig = options.getConfig
  const setConfig = options.setConfig
  const onChange = options.onChange || (() => {})
  let entries = []
  let lastSignature = ""

  function report(list) {
    entries = (Array.isArray(list) ? list : [])
      .filter((item) => item && typeof item.id === "string" && item.id)
      .map((item) => ({
        id: item.id,
        name: typeof item.name === "string" && item.name ? item.name : item.id,
        url: typeof item.url === "string" ? item.url : "",
        connected: Boolean(item.connected),
        builtin: Boolean(item.builtin),
        local: Boolean(item.local),
      }))
    changed()
  }

  function servers() {
    return entries.map((item) => ({ ...item }))
  }

  function setHidden(ids) {
    const config = getConfig()
    const next = [...new Set((Array.isArray(ids) ? ids : []).filter((id) => typeof id === "string" && id))]
    setConfig({ ...config, hiddenServers: next })
  }

  function setConfigServer(id) {
    const config = getConfig()
    setConfig({ ...config, configServer: id })
  }

  function signature() {
    return entries
      .map((item) => `${item.id}:${item.name}:${item.url}:${item.connected ? 1 : 0}:${item.builtin ? 1 : 0}:${item.local ? 1 : 0}`)
      .join("|")
  }

  function changed() {
    const next = signature()
    if (next === lastSignature) return
    lastSignature = next
    onChange()
  }

  return { report, servers, setHidden, setConfigServer }
}

module.exports = { createServerRegistry }
