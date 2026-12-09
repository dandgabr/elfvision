import QtQuick
import QtQuick.Controls as Controls
import QtQuick.Layouts
import org.kde.kirigami as Kirigami
import org.kde.plasma.core as PlasmaCore
import org.kde.plasma.plasmoid
import "presentation.mjs" as Presentation

PlasmoidItem {
    id: panel
    readonly property var client: Plasmoid.client
    readonly property var preferences: Plasmoid.preferences
    readonly property var shared: preferences?.configuration ?? ({})
    readonly property bool demo: shared.mode ? shared.mode === "demo" : Plasmoid.configuration.demo
    readonly property string profile: shared.profile || Plasmoid.configuration.profile
    readonly property string colorScheme: shared.appearance?.colorScheme ?? "system"
    readonly property string clockFormat: shared.appearance?.clockFormat ?? "system"
    readonly property string connectionState: client?.state ?? ""
    readonly property bool online: connectionState === "ready"
    readonly property bool horizontal: Plasmoid.formFactor === PlasmaCore.Types.Horizontal
    readonly property bool inPanel: horizontal || Plasmoid.formFactor === PlasmaCore.Types.Vertical
    readonly property var rows: Presentation.accountRows(shared, demo, client?.connectors ?? [], online, now)
    readonly property var byId: new Map(rows.map(row => [row.id, row]))
    readonly property var active: rows.filter(row => row.state !== "paused")
    readonly property var attention: active.filter(row => score(row) >= 2)
    readonly property var featured: active.reduce((best, row) => {
        if (!best || score(row) > score(best))
            return row
        if (score(row) !== score(best) || row.freshness !== "fresh" || row.state !== "ok")
            return best
        const quota = Presentation.headlineMetric(row.metrics, shared.alertRules)?.percentUsed ?? -1
        const bestQuota = Presentation.headlineMetric(best.metrics, shared.alertRules)?.percentUsed ?? -1
        return quota > bestQuota ? row : best
    }, null)
    readonly property var featuredMetric: featured ? Presentation.headlineMetric(featured.metrics, shared.alertRules) : null
    readonly property string compactValue: featured?.freshness === "fresh" && featured.state === "ok"
        && Number.isFinite(featuredMetric?.percentUsed) ? percent(featuredMetric.percentUsed) : ""
    readonly property bool showRows: online ? rows.length > 0 : rows.some(row => row.metrics.length > 0)
    readonly property bool canStart: connectionState === "service_absent" && preferences?.state === "ready"
        && !shared.mode && (demo || Boolean(profile) && active.length > 0)
    readonly property double lastReading: Presentation.latestReading(rows)
    property double now: Date.now()

    preferredRepresentation: inPanel ? compactRepresentation : fullRepresentation

    ListModel { id: accountOrder }

    function syncRows() {
        // Keep delegates, expanded sections and keyboard focus across snapshot updates.
        for (let index = accountOrder.count - 1; index >= 0; index--) {
            if (!byId.has(accountOrder.get(index).accountId))
                accountOrder.remove(index)
        }
        for (let index = 0; index < rows.length; index++) {
            const id = rows[index].id
            let from = index
            while (from < accountOrder.count && accountOrder.get(from).accountId !== id)
                from++
            if (from === accountOrder.count)
                accountOrder.insert(index, {accountId: id})
            else if (from !== index)
                accountOrder.move(from, index, 1)
        }
    }

    function score(row) {
        if (row.state === "paused")
            return 0
        if (row.credentialState || !["ok", "pending"].includes(row.state))
            return 2
        if (row.freshness !== "fresh" || row.state !== "ok")
            return 0
        const metric = Presentation.headlineMetric(row.metrics, shared.alertRules)
        const severity = Presentation.quotaSeverity(metric, shared.alertRules)
        return severity === "critical" ? 4 : severity === "warning" ? 3 : metric ? 1 : 0
    }

    function percent(value) {
        return i18nc("%1 is a locally formatted percentage number", "%1%", Number(value).toLocaleString(Qt.locale(), "f", 0))
    }

    function metricValue(metric) {
        if (metric.kind === "percent")
            return Number.isFinite(metric.percentUsed) ? i18n("%1 used", percent(metric.percentUsed)) : i18n("Unavailable")
        if (!metric.currency || typeof metric.amount !== "string" || !Number.isFinite(Number(metric.amount)))
            return i18n("Unavailable")
        const value = i18nc("amount and currency code", "%1 %2", Number(metric.amount).toLocaleString(Qt.locale(), "f", 2), metric.currency)
        return metric.kind === "spend" ? i18n("%1 spent", value) : i18n("%1 remaining", value)
    }

    function metricName(metric) {
        let windowName = ""
        switch (metric.window) {
        case "session":
            windowName = metric.windowSecs > 0 && metric.windowSecs % 3600 === 0 ?
                i18np("%1 hour", "%1 hours", metric.windowSecs / 3600) : i18n("Session")
            break
        case "day": windowName = i18n("Day"); break
        case "week": windowName = i18n("Week"); break
        case "month": windowName = i18n("Month"); break
        }
        return [metric.pool?.name, windowName].filter(Boolean).join(" · ")
    }

    function readingAge(timestamp) {
        if (!timestamp)
            return ""
        const minutes = Math.max(0, Math.floor((now - timestamp) / 60000))
        if (minutes < 1)
            return i18n("Updated just now")
        if (minutes < 60)
            return i18np("Updated %1 minute ago", "Updated %1 minutes ago", minutes)
        if (minutes < 1440)
            return i18np("Updated %1 hour ago", "Updated %1 hours ago", Math.floor(minutes / 60))
        return i18np("Updated %1 day ago", "Updated %1 days ago", Math.floor(minutes / 1440))
    }

    function resetText(value, exact) {
        const timestamp = Date.parse(value)
        if (!Number.isFinite(timestamp))
            return ""
        if (exact) {
            const date = new Date(timestamp)
            const time = clockFormat === "system" ? date.toLocaleTimeString(Qt.locale(), Locale.ShortFormat)
                : Qt.formatTime(date, clockFormat === "12h" ? "h:mm AP" : "HH:mm")
            return i18n("Resets %1 at %2", date.toLocaleDateString(Qt.locale(), Locale.ShortFormat), time)
        }
        const minutes = Math.ceil((timestamp - now) / 60000)
        if (minutes <= 0)
            return i18n("Reset due")
        if (minutes < 60)
            return i18np("Resets in %1 minute", "Resets in %1 minutes", minutes)
        if (minutes < 1440)
            return i18np("Resets in %1 hour", "Resets in %1 hours", Math.ceil(minutes / 60))
        return i18np("Resets in %1 day", "Resets in %1 days", Math.ceil(minutes / 1440))
    }

    function statusText(row) {
        if (row.state === "paused")
            return i18n("Paused")
        switch (row.credentialState) {
        case "credential_unbound": return i18n("Connect this account")
        case "credential_missing": return i18n("Credential missing")
        case "locked": return i18n("Wallet locked")
        case "unreadable":
        case "credential_unreadable": return i18n("Credential unreadable")
        case "ambiguous": return i18n("More than one matching credential")
        case "transfer_pending": return i18n("Credential transfer pending")
        case "unavailable": return i18n("Wallet unavailable")
        }
        switch (row.state) {
        case "auth_required": return i18n("Sign-in required")
        case "network": return i18n("Could not update")
        case "rate_limited": return i18n("Update limited by provider")
        case "provider_changed":
        case "parse_error": return i18n("Quota unavailable")
        case "pending": return i18n("Waiting for the first reading")
        }
        if (row.freshness === "expired")
            return i18n("Reading expired")
        if (row.freshness === "stale")
            return i18n("Last known reading")
        const priority = score(row)
        return priority === 4 ? i18n("Critical quota") : priority === 3 ? i18n("Near the limit") : ""
    }

    function emptyTitle() {
        if (connectionState === "connecting" || !connectionState)
            return i18n("Connecting to Elfvision…")
        if (connectionState === "ipc_incompatible")
            return i18n("Elfvision update required")
        if (connectionState === "snapshot_too_large")
            return i18n("Quota data is too large to display")
        if (connectionState === "profile_missing" || (online && !rows.length))
            return demo ? i18n("No demo accounts") : i18n("No accounts to monitor")
        if (connectionState === "service_absent" && !demo && !active.length)
            return i18n("No accounts to monitor")
        if (connectionState === "service_absent")
            return demo ? i18n("Demo monitor stopped") : i18n("Live monitor stopped")
        return i18n("Cannot connect to Elfvision")
    }

    function actionText() {
        if (canStart)
            return i18n("Start monitor")
        if (connectionState === "profile_missing" || (online && !rows.length) ||
                (connectionState === "service_absent" && !demo && !active.length))
            return i18n("Set up accounts")
        return i18n("Configure Elfvision")
    }

    function activateOverviewAction() {
        if (canStart)
            preferences.apply({action: "monitor", mode: demo ? "demo" : "live"})
        else
            configure()
    }

    function configure() {
        const action = Plasmoid.internalAction("configure")
        if (action?.enabled) {
            panel.expanded = false
            Qt.callLater(() => action.trigger())
        }
    }

    function selectProfile() {
        client?.select(demo, profile)
    }

    function receiptText() {
        switch (client?.receipt) {
        case "accepted": return i18n("Refresh requested")
        case "grouped": return i18n("Refresh already requested")
        case "limited": return i18n("Refresh limited. Try again shortly.")
        case "failed": return i18n("Could not request a refresh")
        default: return ""
        }
    }

    function alertText(alert) {
        if (alert.kind === "summary")
            return i18n("More accounts reached quota thresholds")
        const label = byId.get(alert.connector)?.label ?? i18n("Account")
        if (alert.level === "critical" || alert.level === "warning")
            return i18n("%1 · %2", label, alert.level === "critical" ? i18n("Critical quota") : i18n("Near the limit"))
        return i18n("%1 · Connection alert", label)
    }

    function iconSource(provider) {
        switch (provider) {
        case "antigravity":
        case "anthropic-api":
        case "claude":
        case "codex":
        case "command-code":
        case "cursor":
        case "openai-api":
        case "openrouter":
            return Qt.resolvedUrl("icons/" + provider + "-symbolic.svg")
        default:
            return Plasmoid.icon
        }
    }

    onRowsChanged: syncRows()
    onDemoChanged: selectProfile()
    onProfileChanged: selectProfile()
    Component.onCompleted: {
        syncRows()
        selectProfile()
        preferences?.open()
    }
    onExpandedChanged: if (panel.expanded) now = Date.now()

    Timer {
        interval: 15000
        repeat: true
        running: panel.expanded || !panel.inPanel
        onTriggered: panel.now = Date.now()
    }

    Plasmoid.icon: "office-chart-line"
    toolTipMainText: i18n("Elfvision")
    toolTipSubText: featured ? [featured.label, compactValue, statusText(featured)].filter(Boolean).join(" · ") : emptyTitle()

    compactRepresentation: Controls.ToolButton {
        id: compact
        readonly property bool showValue: panel.horizontal && Boolean(panel.compactValue)
        readonly property int priority: panel.featured ? panel.score(panel.featured) : 0
        readonly property int extra: Math.max(0, panel.active.length - 1)
        readonly property real valueWidth: Layout.minimumWidth + contentItem.spacing + compactNumber.implicitWidth
        readonly property real expandedWidth: valueWidth + (extra > 0 ? contentItem.spacing + compactMore.implicitWidth : 0)
        Layout.minimumWidth: Kirigami.Units.iconSizes.small + leftPadding + rightPadding
        Layout.preferredWidth: showValue ? expandedWidth : Layout.minimumWidth
        Accessible.name: i18n("Elfvision: %1", panel.toolTipSubText)
        onClicked: panel.expanded = !panel.expanded

        contentItem: RowLayout {
            spacing: Kirigami.Units.smallSpacing
            Kirigami.Icon {
                Layout.preferredWidth: Kirigami.Units.iconSizes.small
                Layout.preferredHeight: Kirigami.Units.iconSizes.small
                source: panel.featured && compact.showValue ? panel.iconSource(panel.featured.providerId)
                    : panel.attention.length ? "dialog-warning" : Plasmoid.icon
                isMask: true
                color: compact.palette.buttonText
            }
            Controls.Label {
                id: compactNumber
                visible: compact.showValue && compact.width >= compact.valueWidth
                text: compact.priority === 4 ? i18n("! %1", panel.compactValue)
                    : compact.priority === 3 ? i18n("▲ %1", panel.compactValue) : panel.compactValue
                font.bold: true
            }
            Controls.Label {
                id: compactMore
                visible: compact.showValue && compact.extra > 0 && compact.width >= compact.expandedWidth
                text: i18nc("number of additional accounts on the panel", "+%1", compact.extra)
            }
        }
    }

    fullRepresentation: Controls.Pane {
        id: popup
        objectName: "elfvisionOverview"
        padding: Kirigami.Units.largeSpacing
        Layout.minimumWidth: Kirigami.Units.gridUnit * 14
        Layout.preferredWidth: Kirigami.Units.gridUnit * 22
        Layout.minimumHeight: Kirigami.Units.gridUnit * 10
        Layout.preferredHeight: Kirigami.Units.gridUnit * (panel.showRows ? 24 : 11)

        SystemPalette { id: systemPalette }

        readonly property color foreground: panel.colorScheme === "dark" ? "#fafafa"
            : panel.colorScheme === "light" ? "#202124" : systemPalette.windowText

        palette.window: panel.colorScheme === "dark" ? "#202124"
            : panel.colorScheme === "light" ? "#ffffff" : systemPalette.window
        palette.windowText: foreground
        palette.base: panel.colorScheme === "dark" ? "#2c2e33"
            : panel.colorScheme === "light" ? "#f5f6f8" : systemPalette.base
        palette.text: foreground
        palette.button: panel.colorScheme === "dark" ? "#383b40"
            : panel.colorScheme === "light" ? "#f1f3f5" : systemPalette.button
        palette.buttonText: foreground
        background: Rectangle { color: popup.palette.window }

        contentItem: ColumnLayout {
            spacing: Kirigami.Units.largeSpacing

            RowLayout {
                Layout.fillWidth: true
                Kirigami.Heading {
                    level: 3
                    text: i18n("Usage and quotas")
                    color: popup.palette.windowText
                    Layout.fillWidth: true
                }
                Controls.Label {
                    visible: panel.demo
                    text: i18n("Demo data")
                    font: Kirigami.Theme.smallFont
                }
            }

            Controls.Label {
                Layout.fillWidth: true
                visible: panel.showRows && (!panel.online || panel.attention.length > 0)
                text: panel.online ? i18np("▲ %1 account needs attention", "▲ %1 accounts need attention", panel.attention.length)
                    : panel.emptyTitle()
                wrapMode: Text.Wrap
                font.bold: true
            }

            ColumnLayout {
                Layout.fillWidth: true
                Layout.fillHeight: true
                visible: !panel.showRows
                spacing: Kirigami.Units.smallSpacing

                Item { Layout.fillHeight: true }
                Controls.Label {
                    Layout.fillWidth: true
                    horizontalAlignment: Text.AlignHCenter
                    wrapMode: Text.Wrap
                    font.bold: true
                    text: panel.emptyTitle()
                }
                Controls.Button {
                    Layout.alignment: Qt.AlignHCenter
                    visible: panel.connectionState !== "connecting"
                    icon.name: panel.canStart ? "media-playback-start" : "configure"
                    enabled: !panel.canStart || !panel.preferences.busy
                    text: panel.actionText()
                    onClicked: panel.activateOverviewAction()
                }
                Item { Layout.fillHeight: true }
            }

            Controls.ScrollView {
                id: scroll
                Layout.fillWidth: true
                Layout.fillHeight: true
                visible: panel.showRows
                contentWidth: availableWidth

                ColumnLayout {
                    width: scroll.availableWidth
                    spacing: Kirigami.Units.smallSpacing

                    Repeater {
                        model: accountOrder
                        delegate: QuotaCard {
                            required property string accountId
                            row: panel.byId.get(accountId)
                            view: panel
                            Layout.fillWidth: true
                            palette: popup.palette
                        }
                    }

                    Repeater {
                    model: panel.client?.alerts ?? []
                        delegate: Controls.Label {
                            required property var modelData
                            Layout.fillWidth: true
                            text: panel.alertText(modelData)
                            wrapMode: Text.Wrap
                            textFormat: Text.PlainText
                        }
                    }
                }
            }

            Controls.MenuSeparator {
                Layout.fillWidth: true
                visible: panel.showRows
            }

            Controls.Label {
                objectName: "elfvisionFreshness"
                Layout.fillWidth: true
                visible: text.length > 0
                text: panel.receiptText() || panel.readingAge(panel.lastReading)
                wrapMode: Text.Wrap
                font: Kirigami.Theme.smallFont
            }

            Kirigami.InlineMessage {
                Layout.fillWidth: true
                visible: panel.canStart && Boolean(panel.preferences?.error)
                type: Kirigami.MessageType.Error
                text: i18n("Could not start the monitor. Open settings for details.")
            }

            RowLayout {
                Layout.alignment: Qt.AlignRight
                visible: panel.showRows

                Controls.Button {
                    visible: panel.online
                    text: i18n("Refresh")
                    icon.name: "view-refresh"
                    onClicked: panel.client.refresh()
                }
                Controls.Button {
                    visible: panel.canStart
                    enabled: !panel.preferences?.busy
                    text: i18n("Start monitor")
                    icon.name: "media-playback-start"
                    onClicked: panel.activateOverviewAction()
                }
                Controls.Button {
                    text: i18n("Configure")
                    icon.name: "configure"
                    onClicked: panel.configure()
                }
            }
        }
    }
}
