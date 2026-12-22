"use strict"

const test = require("node:test")
const assert = require("node:assert/strict")
const { existsSync, readFileSync } = require("node:fs")
const path = require("node:path")

test("the package exposes the TUI part", () => {
  const pkg = require("../package.json")
  assert.equal(pkg.exports["./tui"], "./src/tui.ts")
  assert.equal(pkg.files.includes("src/tui.ts"), true)
  assert.equal(existsSync(path.join(__dirname, "..", "src", "tui.ts")), true)
})

test("the package exposes the server part", () => {
  const pkg = require("../package.json")
  assert.equal(pkg.exports["./server"], "./src/server.mjs")
  for (const file of ["src/server.mjs", "src/server-rpc.mjs", "src/core/remote.mjs", "src/core/manager.js"]) {
    assert.equal(pkg.files.some((entry) => file === entry || file.startsWith(`${entry}/`)), true, file)
    assert.equal(existsSync(path.join(__dirname, "..", file)), true, file)
  }
  assert.equal(pkg.dependencies["@opentunnel/client"], "0.7.0")
  assert.equal(pkg.dependencies["qrcode-generator"], undefined)
  assert.equal(pkg.dependencies["solid-js"], undefined)
})

test("the package exports the Psychoscript GUI manifest", () => {
  const pkg = require("../package.json")
  assert.equal(pkg.exports["./gui-experimental"], "./gui/plugin.toml")
  assert.equal(pkg.files.includes("gui"), true)
  assert.equal(pkg.files.includes("dist"), false)
  assert.equal(existsSync(path.join(__dirname, "..", "dist")), false)
  assert.equal(pkg.peerDependencies["@opencode/plugin"], ">=2.6.6")
})

test("the server and GUI parts share the desktop-bridge RPC namespace", () => {
  const pkg = require("../package.json")
  const server = readFileSync(path.join(__dirname, "..", "src", "server.mjs"), "utf8")
  const rpc = readFileSync(path.join(__dirname, "..", "src", "server-rpc.mjs"), "utf8")
  const manifest = readFileSync(path.join(__dirname, "..", "gui", "plugin.toml"), "utf8")
  assert.ok(server.includes(`id: "${pkg.name}"`), "server plugin id is the package id")
  assert.ok(manifest.includes('id = "desktop-bridge"'), "GUI plugin id")
  assert.ok(rpc.includes('id: "desktop-bridge.bridge"'), "bridge RPC id is under the GUI plugin id")
  assert.ok(rpc.includes('id: "desktop-bridge.remote"'), "remote RPC id is under the GUI plugin id")
})
