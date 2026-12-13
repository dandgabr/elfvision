import QtQuick
import QtQuick.Controls as Controls
import QtQuick.Layouts
import org.kde.kirigami as Kirigami
import org.kde.plasma.core as PlasmaCore
import org.kde.plasma.plasmoid
import "presentation.mjs" as Presentation
import "themePresentation.mjs" as Appearance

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
    readonly property var indicator: Presentation.indicatorProjection({
        rows, rules: shared.alertRules,
        selection: demo
            ? (Plasmoid.configuration.barDemoMode === "manual" ? Plasmoid.configuration.barDemoIds : [])
            : (Plasmoid.configuration.barLiveMode === "manual" ? Plasmoid.configuration.barLiveIds : []),
        count: Plasmoid.configuration.barCount,
        metricPreference: Plasmoid.configuration.barMetric
    })
    readonly property var popupRows: Presentation.popupRows(rows,
        demo ? Plasmoid.configuration.popupDemoOrder : Plasmoid.configuration.popupLiveOrder,
        demo ? Plasmoid.configuration.popupDemoHidden : Plasmoid.configuration.popupLiveHidden)
    readonly property bool showRows: online ? popupRows.length > 0 : popupRows.some(row => row.metrics.length > 0)
    readonly property bool allHidden: rows.length > 0 && !popupRows.length
    readonly property string popupMetric: Plasmoid.configuration.popupMetric ?? "session"
    readonly property bool autoOpen: Plasmoid.configuration.autoOpen ?? true
    readonly property string resetFormat: Plasmoid.configuration.resetFormat ?? "short"
    readonly property rect workArea: Plasmoid.containment?.availableScreenRect ?? Qt.rect(0, 0, 0, 0)
    readonly property real workWidth: Math.max(1, (workArea.width || Screen.width || 1280) - Kirigami.Units.gridUnit)
    readonly property real workHeight: Math.max(1, (workArea.height || Screen.height || 720) - Kirigami.Units.gridUnit)
    readonly property bool canStart: connectionState === "service_absent" && preferences?.state === "ready"
        && !shared.mode && (demo || Boolean(profile) && active.length > 0)
    readonly property double lastReading: Presentation.latestReading(rows)
    property double now: Date.now()

    preferredRepresentation: inPanel ? compactRepresentation : fullRepresentation
    LayoutMirroring.enabled: Application.layoutDirection === Qt.RightToLeft
    LayoutMirroring.childrenInherit: true

    ListModel { id: accountOrder }

    function syncRows() {
        // Keep delegates, expanded sections and keyboard focus across snapshot updates.
        const visibleIds = new Set(popupRows.map(row => row.id))
        for (let index = accountOrder.count - 1; index >= 0; index--) {
            if (!visibleIds.has(accountOrder.get(index).accountId))
                accountOrder.remove(index)
        }
        for (let index = 0; index < popupRows.length; index++) {
            const id = popupRows[index].id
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
        return Presentation.accountAttention(row, shared.alertRules).priority
    }

    function percent(value) {
        return i18nc("%1 is a locally formatted percentage number", "%1%", Number(value).toLocaleString(Qt.locale(), "f", 0))
    }

    function amount(metric) {
        if (!metric.currency || typeof metric.amount !== "string" || !Number.isFinite(Number(metric.amount)))
            return ""
        return Number(metric.amount).toLocaleCurrencyString(Qt.locale(), metric.currency)
    }

    function metricValue(metric) {
        if (metric.kind === "percent")
            return Number.isFinite(metric.percentUsed) ? i18n("%1 used", percent(metric.percentUsed)) : i18n("Unavailable")
        const value = amount(metric)
        if (!value)
            return i18n("Unavailable")
        const limit = Number(metric.limit)
        if (metric.kind === "spend" && Number.isFinite(limit) && limit > 0) {
            const remaining = Math.max(0, limit - Number(metric.amount)).toLocaleCurrencyString(Qt.locale(), metric.currency)
            return i18n("%1 spent · %2 left within monthly limit", value, remaining)
        }
        const balance = metric.kind === "spend" ? i18n("%1 spent", value) : i18n("%1 remaining", value)
        return Number.isFinite(metric.percentUsed) ? i18n("%1 · %2", balance, i18n("%1 used", percent(metric.percentUsed))) : balance
    }

    function compactText(item, abbreviated) {
        const metric = item.metric
        const row = item.row
        if (!metric || row.freshness !== "fresh" || row.state !== "ok" || row.credentialState)
            return item.priority === 2 ? "!" : ""
        const value = Number.isFinite(metric.percentUsed)
            ? (abbreviated ? Number(metric.percentUsed).toLocaleString(Qt.locale(), "f", 0) : percent(metric.percentUsed))
            : amount(metric)
        const window = metricName(metric)
        const reading = !abbreviated && window ? i18n("%1 · %2", value, window) : value
        return item.severity === "critical" ? i18n("! %1", reading)
            : item.severity === "warning" ? i18n("▲ %1", reading) : reading
    }

    function accountSummary(item) {
        const row = item.row
        const metric = item.metric
        const urgentWindow = item.severity !== "ok" && item.urgent !== metric ? metricName(item.urgent) : ""
        return [row.label, metric ? metricName(metric) : "", metric ? metricValue(metric) : "",
            urgentWindow, statusText(row)].filter(Boolean).join(" · ")
    }

    function overflowLabel(count) {
        return i18nc("number of additional accounts on the panel", "+%1", Number(count).toLocaleString(Qt.locale(), "f", 0))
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
        const hours = Math.floor(minutes / 60)
        const days = Math.floor(hours / 24)
        const remainder = minutes % 60
        if (resetFormat === "short") {
            if (days)
                return i18nc("short quota reset countdown in days and hours", "%1d %2h", days, hours % 24)
            if (hours)
                return i18nc("short quota reset countdown in hours and minutes", "%1h%2", hours,
                    Number(remainder).toLocaleString(Qt.locale(), "f", 0).padStart(2, "0"))
            return i18nc("short quota reset countdown in minutes", "%1 min", minutes)
        }
        if (days)
            return i18np("Resets in %1 day", "Resets in %1 days", days)
        if (!hours)
            return i18np("Resets in %1 minute", "Resets in %1 minutes", minutes)
        const hourText = i18np("%1 hour", "%1 hours", hours)
        const minuteText = i18np("%1 minute", "%1 minutes", remainder)
        return remainder ? i18n("Resets in %1 %2", hourText, minuteText) : i18n("Resets in %1", hourText)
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
        case "auth_required":
            if (row.reason === "reporting_permission")
                return i18n("API key cannot read organization costs")
            if (["openai-api", "anthropic-api"].includes(row.providerId))
                return row.reason === "rejected" ? i18n("API key rejected") : i18n("API key required")
            return i18n("Sign-in required")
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
        if (row.quotaAvailability === "awaiting_data")
            return i18n("Waiting for this month’s data.")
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
        case "openai-api":
            return Qt.resolvedUrl("icons/" + provider + "-symbolic.svg")
        default:
            return Plasmoid.icon
        }
    }

    function observeAlerts() {
        if (client?.state === "ready")
            Plasmoid.observeAlerts(profile, demo, client.alerts)
        else
            Plasmoid.suspendAlerts()
    }

    function openEditor(indicator, returnToPopup) {
        panel.expanded = false
        editor.indicator = indicator
        editor.returnToPopup = returnToPopup
        editorForm.active = true
        editorForm.item.demoList = panel.demo
        editorForm.item.loadDraft(Plasmoid.configuration)
        Qt.callLater(() => {
            editor.show()
            editor.requestActivate()
        })
    }

    Connections {
        target: panel.client
        function onChanged() { panel.observeAlerts() }
    }

    Connections {
        target: Plasmoid
        function onOpenOverviewRequested() { panel.expanded = true }
        function onOpenAccountsRequested() { panel.configure() }
    }

    onPopupRowsChanged: syncRows()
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
    Plasmoid.contextualActions: [
        PlasmaCore.Action {
            text: i18n("Items in the panel…")
            icon.name: "configure"
            onTriggered: panel.openEditor(true, false)
        }
    ]
    toolTipMainText: i18n("Elfvision")
    toolTipSubText: {
        if (!indicator.items.length)
            return emptyTitle()
        const summaries = indicator.items.map(item => accountSummary(item))
        const visibleCount = panel.compactRepresentationItem?.fit?.count ?? indicator.items.length
        const more = indicator.activeCount - visibleCount
        if (more > 0)
            summaries.push(i18np("%1 active account outside the indicator", "%1 active accounts outside the indicator", more))
        if (attention.length > 0)
            summaries.push(i18np("%1 account needs attention", "%1 accounts need attention", attention.length))
        return summaries.join("\n")
    }

    Controls.ApplicationWindow {
        id: editor
        property bool indicator: true
        property bool returnToPopup: false
        visible: false
        flags: Qt.Dialog
        title: indicator ? i18n("Items in the panel") : i18n("Choose cards")
        width: Math.min(panel.workWidth, Kirigami.Units.gridUnit * 27)
        height: Math.min(panel.workHeight, Kirigami.Units.gridUnit * 30)
        onClosing: {
            editorForm.active = false
            restoreFocus()
        }

        Shortcut {
            sequences: [StandardKey.Cancel]
            onActivated: editor.close()
        }

        function restoreFocus() {
            if (returnToPopup) {
                returnToPopup = false
                panel.expanded = true
                Qt.callLater(() => panel.fullRepresentationItem?.focusSettings())
            } else {
                panel.compactRepresentationItem?.forceActiveFocus()
            }
        }

        Component {
            id: indicatorForm
            ConfigIndicator { inlineEditor: true }
        }
        Component {
            id: popupForm
            ConfigPopup { inlineEditor: true }
        }

        Connections {
            target: editorForm.item
            function onAccountsRequested() {
                editor.returnToPopup = false
                editor.close()
                panel.configure()
            }
        }

        ColumnLayout {
            anchors.fill: parent
            anchors.margins: Kirigami.Units.largeSpacing

            Loader {
                id: editorForm
                active: false
                Layout.fillWidth: true
                Layout.fillHeight: true
                sourceComponent: editor.indicator ? indicatorForm : popupForm
            }
            Controls.DialogButtonBox {
                Layout.fillWidth: true
                standardButtons: Controls.DialogButtonBox.Ok | Controls.DialogButtonBox.Cancel
                onAccepted: {
                    editorForm.item.applyDraft(Plasmoid.configuration)
                    editor.close()
                }
                onRejected: editor.close()
            }
        }
    }

    compactRepresentation: Controls.ToolButton {
        id: compact
        readonly property real iconSize: Kirigami.Units.iconSizes.small
        readonly property real itemSpacing: Kirigami.Units.smallSpacing
        readonly property var entries: panel.indicator.items.map(item => {
            const full = panel.compactText(item, false)
            const abbreviated = panel.compactText(item, true)
            return {
                item, fullText: full, compactText: abbreviated,
                full: iconSize + (full ? itemSpacing + Math.ceil(measure.advanceWidth(full)) : 0),
                compact: iconSize + (abbreviated ? itemSpacing + Math.ceil(measure.advanceWidth(abbreviated)) : 0)
            }
        })
        readonly property var overflowWidths: [0, ...entries.map((entry, index) =>
            Math.ceil(measure.advanceWidth(panel.overflowLabel(panel.indicator.activeCount - index - 1))))]
        readonly property string mode: Plasmoid.configuration.barCompact ?? "auto"
        readonly property var natural: Presentation.indicatorFit(entries, panel.indicator.activeCount, mode,
            Infinity, itemSpacing, overflowWidths)
        readonly property var fit: Presentation.indicatorFit(entries, panel.indicator.activeCount, mode,
            panel.horizontal ? availableWidth : 0, itemSpacing, overflowWidths)

        clip: true
        Layout.minimumWidth: iconSize + leftPadding + rightPadding
        Layout.preferredWidth: panel.horizontal && natural.count
            ? natural.width + leftPadding + rightPadding : Layout.minimumWidth
        implicitWidth: Layout.preferredWidth
        font.bold: true
        Accessible.name: i18n("Elfvision")
        Accessible.description: panel.toolTipSubText
        onClicked: panel.expanded = !panel.expanded

        FontMetrics { id: measure; font: compact.font }

        contentItem: Item {
            Row {
                anchors.centerIn: parent
                spacing: compact.itemSpacing
                Kirigami.Icon {
                    visible: !compact.fit.count
                    width: compact.iconSize
                    height: width
                    anchors.verticalCenter: parent.verticalCenter
                    source: panel.attention.length ? "dialog-warning" : Plasmoid.icon
                    isMask: true
                    color: compact.palette.buttonText
                }
                Repeater {
                    model: compact.entries.slice(0, compact.fit.count)

                    delegate: Row {
                        required property var modelData
                        spacing: compact.itemSpacing
                        anchors.verticalCenter: parent.verticalCenter

                        Kirigami.Icon {
                            width: compact.iconSize
                            height: width
                            anchors.verticalCenter: parent.verticalCenter
                            source: panel.iconSource(modelData.item.row.providerId)
                            isMask: true
                            color: compact.palette.buttonText
                        }
                        Controls.Label {
                            anchors.verticalCenter: parent.verticalCenter
                            visible: text.length > 0
                            text: compact.fit.compact ? modelData.compactText : modelData.fullText
                            textFormat: Text.PlainText
                            font: compact.font
                            color: compact.palette.buttonText
                        }
                    }
                }
                Controls.Label {
                    visible: compact.fit.count > 0 && compact.fit.overflow > 0
                    anchors.verticalCenter: parent.verticalCenter
                    text: panel.overflowLabel(compact.fit.overflow)
                    font: compact.font
                    color: compact.palette.buttonText
                }
            }
        }
    }

    fullRepresentation: Controls.Pane {
        id: popup
        objectName: "elfvisionOverview"
        padding: Kirigami.Units.largeSpacing
        readonly property bool particleGutter: ["leaves", "motes"].includes(visualTheme.motion)
            && width >= Kirigami.Units.gridUnit * 14
        leftPadding: particleGutter ? Math.max(padding, Kirigami.Units.gridUnit * 1.3) : padding
        rightPadding: leftPadding
        readonly property var materialWindow: panel.inPanel ? popup.Window.window : null
        readonly property bool ownsPopupFrame: Plasmoid.themeCatalog?.ownsPopupFrame(materialWindow) ?? false
        leftInset: ownsPopupFrame ? -(materialWindow.leftPadding ?? materialWindow.margins?.left ?? 0) : 0
        rightInset: ownsPopupFrame ? -(materialWindow.rightPadding ?? materialWindow.margins?.right ?? 0) : 0
        topInset: ownsPopupFrame ? -(materialWindow.topPadding ?? materialWindow.margins?.top ?? 0) : 0
        bottomInset: ownsPopupFrame ? -(materialWindow.bottomPadding ?? materialWindow.margins?.bottom ?? 0) : 0
        Layout.preferredWidth: Math.min(panel.workWidth,
            Plasmoid.configuration.popupWidth || Kirigami.Units.gridUnit * 22)
        Layout.maximumWidth: panel.workWidth
        Layout.preferredHeight: Math.min(Layout.maximumHeight, overview.implicitHeight + topPadding + bottomPadding)
        Layout.maximumHeight: Math.min(panel.workHeight,
            Plasmoid.configuration.popupMaxHeight || panel.workHeight * 0.8)

        SystemPalette { id: systemPalette }

        readonly property var visualTheme: Appearance.theme(Plasmoid.themeCatalog?.entries ?? [],
            Plasmoid.configuration.themeId, panel.colorScheme,
            {bg: systemPalette.window, surface: systemPalette.base, fg: systemPalette.windowText,
                accent: systemPalette.highlight}, Plasmoid.themeCatalog?.fontFamilies ?? [])

        function focusSettings() {
            if (chooseCards.visible)
                chooseCards.forceActiveFocus()
            else
                settings.forceActiveFocus()
        }

        function updatePopupMaterial() {
            Plasmoid.themeCatalog?.setPopupMaterial(materialWindow, surface.appliedMaterial)
        }
        onMaterialWindowChanged: Qt.callLater(updatePopupMaterial)

        palette.window: visualTheme.bg
        palette.windowText: visualTheme.fg
        palette.base: visualTheme.surface
        palette.text: visualTheme.fg
        palette.button: visualTheme.surface2
        palette.buttonText: visualTheme.fg
        palette.highlight: visualTheme.accent
        palette.highlightedText: visualTheme.accentFg
        font.family: visualTheme.bodyFamily || Kirigami.Theme.defaultFont.family

        background: PopupSurface {
            id: surface
            theme: popup.visualTheme
            material: Plasmoid.configuration.material
            effects: Plasmoid.configuration.effects
            transparency: Plasmoid.configuration.transparency
            nativeSurface: (Plasmoid.themeCatalog?.frostedSupported ?? false)
                && Plasmoid.themeCatalog.nativeFrosted(popup.materialWindow)
            active: panel.expanded || !panel.inPanel
            onAppliedMaterialChanged: Qt.callLater(popup.updatePopupMaterial)
        }

        contentItem: Controls.ScrollView {
            id: scroll
            contentWidth: availableWidth
            Controls.ScrollBar.horizontal.policy: Controls.ScrollBar.AlwaysOff

            ColumnLayout {
                id: overview
                width: scroll.availableWidth
                spacing: Kirigami.Units.largeSpacing

                RowLayout {
                    Layout.fillWidth: true
                    Kirigami.Heading {
                        level: 3
                        text: i18n("Usage and quotas")
                        color: popup.palette.windowText
                        font.family: popup.visualTheme.displayFamily || popup.font.family
                        wrapMode: Text.Wrap
                        Layout.fillWidth: true
                    }
                    Controls.ToolButton {
                        id: settings
                        text: i18n("Configure Elfvision")
                        icon.name: "configure"
                        display: Controls.AbstractButton.IconOnly
                        Accessible.name: text
                        Controls.ToolTip.visible: hovered || activeFocus
                        Controls.ToolTip.text: text
                        onClicked: panel.configure()
                    }
                }

                Controls.Label {
                    Layout.fillWidth: true
                    visible: panel.demo
                    text: i18n("Demo data")
                    font: Kirigami.Theme.smallFont
                    wrapMode: Text.Wrap
                }

                Controls.Label {
                    Layout.fillWidth: true
                    visible: panel.showRows && (!panel.online || panel.attention.length > 0)
                    text: panel.online ? i18np("▲ %1 account needs attention", "▲ %1 accounts need attention", panel.attention.length)
                        : panel.emptyTitle()
                    wrapMode: Text.Wrap
                    font.bold: true
                }

                Controls.Label {
                    Layout.fillWidth: true
                    visible: panel.allHidden || !panel.showRows
                    horizontalAlignment: Text.AlignHCenter
                    wrapMode: Text.Wrap
                    font.bold: true
                    text: panel.allHidden ? i18n("All quota cards are hidden") : panel.emptyTitle()
                }
                Controls.Button {
                    id: chooseCards
                    Layout.alignment: Qt.AlignHCenter
                    visible: panel.allHidden
                    text: i18n("Choose cards…")
                    onClicked: panel.openEditor(false, true)
                }
                Controls.Button {
                    Layout.alignment: Qt.AlignHCenter
                    visible: !panel.allHidden && !panel.showRows && panel.connectionState !== "connecting"
                    icon.name: panel.canStart ? "media-playback-start" : "configure"
                    enabled: !panel.canStart || !panel.preferences.busy
                    text: panel.actionText()
                    onClicked: panel.activateOverviewAction()
                }

                Repeater {
                    model: accountOrder
                    delegate: QuotaCard {
                        required property string accountId
                        row: panel.byId.get(accountId)
                        view: panel
                        visualTheme: popup.visualTheme
                        Layout.fillWidth: true
                        visible: panel.showRows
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

                Controls.MenuSeparator {
                    Layout.fillWidth: true
                    visible: panel.showRows || panel.allHidden
                }

                Controls.Label {
                    objectName: "elfvisionFreshness"
                    Layout.fillWidth: true
                    visible: text.length > 0
                    text: panel.readingAge(panel.lastReading)
                    wrapMode: Text.Wrap
                    font: Kirigami.Theme.smallFont
                }

                Controls.Label {
                    objectName: "elfvisionRefreshReceipt"
                    Layout.fillWidth: true
                    visible: text.length > 0
                    text: panel.receiptText()
                    wrapMode: Text.Wrap
                    font: Kirigami.Theme.smallFont
                }

                Kirigami.InlineMessage {
                    Layout.fillWidth: true
                    visible: panel.canStart && Boolean(panel.preferences?.error)
                    type: Kirigami.MessageType.Error
                    text: i18n("Could not start the monitor. Open settings for details.")
                }

                Flow {
                    Layout.fillWidth: true
                    spacing: Kirigami.Units.smallSpacing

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
                        id: legend
                        text: i18n("Indicator legend")
                        checkable: true
                        icon.name: "help-contextual"
                    }
                }

                Controls.Label {
                    Layout.fillWidth: true
                    visible: legend.checked
                    text: i18n("▲ Near the limit. ! Critical quota or connection problem. +N counts active accounts outside the indicator. Percentages show quota used.")
                    wrapMode: Text.Wrap
                    textFormat: Text.PlainText
                }
            }
        }
    }
}
