import QtQuick
import QtQuick.Controls as Controls
import QtQuick.Layouts
import org.kde.kirigami as Kirigami
import org.kde.plasma.plasmoid

PlasmoidItem {
    id: panel
    readonly property var client: Plasmoid.client
    readonly property bool demo: Plasmoid.configuration.demo
    readonly property string profile: Plasmoid.configuration.profile
    property double now: Date.now()

    function selectProfile() {
        client.select(demo, profile)
    }

    function statusText() {
        switch (client.state) {
        case "ready": return client.connectors.length ? i18n("Connected") : i18n("Cache is empty")
        case "profile_missing": return i18n("Set the Live profile ID in widget settings.")
        case "service_absent": return demo ? i18n("Start elfvision --demo serve in a terminal.") :
                                              i18n("Start elfvision serve in a terminal.")
        case "ipc_incompatible": return i18n("Incompatible Elfvision service.")
        case "snapshot_too_large": return i18n("The service response is too large.")
        case "connecting": return i18n("Connecting to Elfvision…")
        default: return i18n("The local service connection is unavailable.")
        }
    }

    function receiptText() {
        switch (client.receipt) {
        case "accepted": return i18n("Refresh requested.")
        case "grouped": return i18n("Refresh already requested.")
        case "limited": return i18n("Refresh limited. Try again shortly.")
        case "failed": return i18n("Could not request a refresh.")
        default: return ""
        }
    }

    function connectorAge(value) {
        const elapsed = now - Date.parse(value)
        return Number.isFinite(elapsed) ? i18n("%1 min ago", Math.max(0, Math.floor(elapsed / 60000))) : ""
    }

    function metricText(metric) {
        const value = metric.kind === "percent" && typeof metric.percentUsed === "number" ? i18n("%1%", metric.percentUsed) :
            typeof metric.amount === "string" && metric.currency ? i18n("%1 %2", metric.amount, metric.currency) :
            i18n("Unavailable")
        const windowName = metric.pool?.name ? i18n("%1 · %2", metric.pool.name, metric.window) : metric.window
        const date = new Date(metric.resetsAt)
        return metric.resetsAt && Number.isFinite(date.getTime()) ?
            i18n("%1: %2 · resets %3", windowName, value, date.toLocaleString()) :
            i18n("%1: %2", windowName, value)
    }

    Component.onCompleted: selectProfile()
    onDemoChanged: selectProfile()
    onProfileChanged: selectProfile()

    Plasmoid.icon: "office-chart-line"
    toolTipMainText: i18n("Elfvision")
    toolTipSubText: statusText()

    compactRepresentation: Controls.ToolButton {
        icon.name: panel.client.state === "ready" ? "office-chart-line" : "dialog-information"
        Accessible.name: i18n("Elfvision: %1", panel.statusText())
        onClicked: panel.expanded = !panel.expanded
    }

    fullRepresentation: ColumnLayout {
        Layout.minimumWidth: Kirigami.Units.gridUnit * 16
        Layout.preferredWidth: Kirigami.Units.gridUnit * 22
        Layout.minimumHeight: Kirigami.Units.gridUnit * 12

        Timer {
            interval: 15000
            repeat: true
            running: parent.visible
            onTriggered: panel.now = Date.now()
        }

        Controls.Label {
            Layout.fillWidth: true
            text: panel.demo ? i18n("Demo · %1", panel.statusText()) : panel.statusText()
            wrapMode: Text.Wrap
            textFormat: Text.PlainText
        }

        Controls.ScrollView {
            Layout.fillWidth: true
            Layout.fillHeight: true
            contentWidth: availableWidth

            ColumnLayout {
                width: parent ? parent.width : 0
                Repeater {
                    model: panel.client.connectors
                    delegate: ColumnLayout {
                        id: connector
                        required property var modelData
                        Layout.fillWidth: true

                        Controls.Label {
                            Layout.fillWidth: true
                            font.bold: true
                            text: i18n("%1 · %2", connector.modelData.providerId, connector.modelData.state)
                            elide: Text.ElideRight
                            textFormat: Text.PlainText
                        }

                        Controls.Label {
                            Layout.fillWidth: true
                            text: panel.client.state === "ready" ?
                                [connector.modelData.freshness, panel.connectorAge(connector.modelData.fetchedAt)].filter(Boolean).join(" · ") :
                                i18n("Last received data · %1", panel.connectorAge(connector.modelData.fetchedAt))
                            textFormat: Text.PlainText
                        }

                        Repeater {
                            model: (connector.modelData.metrics || []).slice(0, 16)
                            delegate: Controls.Label {
                                required property var modelData
                                Layout.fillWidth: true
                                text: panel.metricText(modelData)
                                wrapMode: Text.Wrap
                                textFormat: Text.PlainText
                            }
                        }
                    }
                }

                Repeater {
                    model: panel.client.alerts
                    delegate: Controls.Label {
                        required property var modelData
                        Layout.fillWidth: true
                        text: i18n("Alert · %1", [modelData.connector, modelData.level || modelData.kind].filter(Boolean).join(" · "))
                        wrapMode: Text.Wrap
                        textFormat: Text.PlainText
                    }
                }
            }
        }

        RowLayout {
            Controls.Button {
                text: i18n("Refresh")
                enabled: panel.client.state === "ready"
                onClicked: panel.client.refresh()
            }

            Controls.Label {
                Layout.fillWidth: true
                text: panel.receiptText()
                wrapMode: Text.Wrap
                textFormat: Text.PlainText
            }
        }
    }
}
