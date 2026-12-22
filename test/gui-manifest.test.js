"use strict"

const test = require("node:test")
const assert = require("node:assert/strict")
const { existsSync, readFileSync, readdirSync } = require("node:fs")
const path = require("node:path")

const root = path.join(__dirname, "..")
const gui = path.join(root, "gui")
const manifest = readFileSync(path.join(gui, "plugin.toml"), "utf8")

function value(key) {
  const found = new RegExp(`^${key}\\s*=\\s*(.+)$`, "m").exec(manifest)
  assert.ok(found, `${key} in plugin.toml`)
  return JSON.parse(found[1])
}

test("the GUI manifest is a Psychoscript 1.22 plugin", () => {
  const pkg = require("../package.json")
  assert.equal(value("id"), "desktop-bridge")
  assert.equal(value("name"), "Desktop Bridge")
  assert.equal(value("version"), pkg.version)
  assert.equal(value("contract"), "1.22")
  assert.equal(value("entry"), "init.js")
  assert.equal(value("app"), "app.js")
  assert.equal(value("license"), "Apache-2.0")
  for (const capability of ["server-rpc", "server-write", "network"]) {
    assert.ok(value("capabilities").includes(capability), capability)
  }
  assert.equal(existsSync(path.join(gui, "init.js")), true)
  assert.equal(existsSync(path.join(gui, "app.js")), true)
  assert.match(manifest, /\[\[stores\]\]\nname = "web"/)
})

test("the GUI half uses only the Psychoscript host modules", () => {
  for (const file of readdirSync(gui).filter((name) => name.endsWith(".js"))) {
    const source = readFileSync(path.join(gui, file), "utf8")
    assert.equal(source.includes("@opencode/plugin/gui"), false, file)
    assert.equal(source.includes("solid-js"), false, file)
    assert.equal(/require\(\s*["'`]node:/.test(source), false, file)
    assert.equal(/\bdocument\b/.test(source), false, file)
    assert.equal(/\bnavigator\b/.test(source), false, file)
    assert.equal(/innerHTML/.test(source), false, file)
  }
})

test("the search entries name rendered settings rows", () => {
  const view = readFileSync(path.join(gui, "view.js"), "utf8")
  for (const id of ["desktop-bridge.enabled", "desktop-bridge.pair", "desktop-bridge.config-server", "desktop-bridge.admin-token"]) {
    assert.ok(view.includes(`"${id}"`), id)
  }
})
