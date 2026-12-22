"use strict"

const ui = require("@opencode/ui")

function renderWebPage(view, context) {
  const { state, actions, t, editors } = context
  const web = state.web || { list: [], output: "", error: "" }
  return ui.col({ gap: 18, pad: 20, scrollY: true }, [
    ui.settingsList({ title: t("webTitle") }, [
      ui.settingsRow(
        { id: "desktop-bridge.web-url", title: t("bridgeUrl"), description: t("webUrlHint") },
        ui.field({ editor: editors.webUrl, mono: true }),
      ),
      ui.settingsRow(
        { id: "desktop-bridge.web-token", title: t("adminToken"), description: t("webTokenHint") },
        ui.field({ editor: editors.webToken, mono: true, secure: true }),
      ),
      ui.settingsRow(
        { id: "desktop-bridge.web-servers", title: t("webServers"), description: t("webServersHint") },
        web.list.length
          ? ui.col(
              { gap: 4 },
              web.list.map((server) => ui.text(`${server.name} · ${server.url}`, { wrap: true, color: "text-weak" })),
            )
          : ui.text(t("noBrowserServers"), { color: "text-weak" }),
      ),
      ui.settingsRow(
        { id: "desktop-bridge.web-actions", title: t("webTitle") },
        ui.row({ gap: 8, wrap: true }, [
          ui.button({ text: t("syncServers"), variant: "primary", onPress: () => actions.webSync() }),
          ui.button({ text: t("pair"), variant: "neutral", onPress: () => actions.webPair() }),
          ui.button({ text: t("refreshStatus"), variant: "ghost", onPress: () => actions.webStatus() }),
        ]),
      ),
    ]),
    web.output ? ui.text(web.output, { mono: true, selectable: true, wrap: true }) : null,
    web.error ? ui.text(web.error, { color: "status-danger" }) : null,
  ])
}

module.exports = { renderWebPage }
