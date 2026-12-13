import QtQuick
import QtQuick.Controls as Controls
import QtQuick.Layouts
import org.kde.kirigami as Kirigami
import "presentation.mjs" as Presentation

Controls.Pane {
    id: card
    required property var row
    required property var view
    property var visualTheme: null
    readonly property bool gemini: row?.providerId === "gemini-api"
    readonly property bool anthropic: row?.providerId === "anthropic-api"
    readonly property var anthropicLimits: anthropic ? Presentation.anthropicLimitGroups(row?.configuredLimits) : []
    readonly property var anthropicCap: anthropic ? row?.configuredLimits?.find(limit => limit.unit === "usd_month") : null
    readonly property bool anthropicCostPending: anthropic && !neutral && row?.quotaAvailability === "awaiting_data"
    readonly property var orderedMetrics: Presentation.cardMetrics(row?.metrics ?? [], view.shared.alertRules)
    readonly property var headline: Presentation.preferredMetric(orderedMetrics, view.shared.alertRules, view.popupMetric ?? "session")
        ?? orderedMetrics[0] ?? null
    readonly property bool neutral: row?.freshness !== "fresh" || row?.state !== "ok" || Boolean(row?.credentialState)
    readonly property var attention: row ? Presentation.accountAttention(row, view.shared.alertRules) : null
    readonly property string attentionSeverity: attention?.severity ?? "ok"
    readonly property string attentionState: [row?.state, row?.credentialState, attentionSeverity].join(":")
    readonly property string status: {
        const message = row ? view.statusText(row) : ""
        const window = attentionSeverity !== "ok" && attention.metric !== headline ? view.metricName(attention.metric) : ""
        return message && window ? i18n("%1 · %2", window, message) : message
    }
    readonly property bool recovery: Boolean(row?.credentialState) || row?.state === "auth_required" || row?.limitsStatus === "project_required"
    readonly property bool hasDetails: (anthropic && !neutral) || (gemini
        ? Boolean(row?.configuredLimits?.length || row?.dataRefreshedAt || orderedMetrics.length > 1)
        : Boolean(row?.configuredLimits?.length || row?.dataRefreshedAt || row?.limitsStatus) || orderedMetrics.some((metric, index) =>
            index > 0 && metric !== headline || Boolean(view.resetText(metric.resetsAt, true))))
    readonly property bool showDetails: hasDetails && Presentation.cardExpanded(view.autoOpen ?? false,
        attention?.priority >= 2, attentionState, manualDisclosure)
    property var manualDisclosure: null
    property bool showGeminiUsage: false
    property bool showAllAnthropicLimits: false

    onAttentionStateChanged: {
        if (manualDisclosure && manualDisclosure.state !== attentionState)
            manualDisclosure = null
    }

    function valueColor(level) {
        return level === "critical" ? (visualTheme?.danger ?? Kirigami.Theme.negativeTextColor)
            : level === "warning" ? (visualTheme?.warn ?? Kirigami.Theme.neutralTextColor) : palette.text
    }

    function limitUnit(unit) {
        const units = {rpm: i18n("requests/min"), rpd: i18n("requests/day"), tpm: i18n("tokens/min"),
            tpd: i18n("tokens/day"), itpm: i18n("input tokens/min"), uncached_itpm: i18n("uncached input tokens/min"),
            otpm: i18n("output tokens/min"), fast_uncached_itpm: i18n("fast uncached input tokens/min"),
            fast_otpm: i18n("fast output tokens/min")}
        return units[unit] ?? ""
    }

    padding: 0
    font.family: visualTheme?.bodyFamily || Kirigami.Theme.defaultFont.family

    background: Rectangle {
        radius: card.visualTheme?.radius ?? Kirigami.Units.cornerRadius
        color: card.palette.base
        border.width: card.visualTheme?.borderWidth ?? 1
        border.color: card.visualTheme?.border ?? Qt.tint(card.palette.base,
            Qt.rgba(card.palette.text.r, card.palette.text.g, card.palette.text.b, 0.24))
    }

    contentItem: ColumnLayout {
        spacing: Kirigami.Units.smallSpacing

        Controls.ItemDelegate {
            id: disclosure
            objectName: "elfvisionQuotaDisclosure"
            Layout.fillWidth: true
            padding: Kirigami.Units.largeSpacing
            checkable: card.hasDetails
            checked: card.showDetails
            focusPolicy: card.hasDetails ? Qt.StrongFocus : Qt.NoFocus
            hoverEnabled: card.hasDetails
            Accessible.name: [card.row?.label, card.headline ? card.view.metricName(card.headline) : "",
                card.headline ? card.view.metricValue(card.headline) : "", card.status].filter(Boolean).join(" · ")
            Accessible.description: !card.hasDetails ? ""
                : card.showDetails ? i18n("Hide quota details") : i18n("Show quota details")
            onToggled: card.manualDisclosure = {state: card.attentionState, expanded: checked}

            background: Rectangle {
                radius: card.visualTheme?.radius ?? Kirigami.Units.cornerRadius
                color: disclosure.activeFocus || disclosure.hovered ? Qt.tint(card.palette.base, Qt.rgba(
                    card.palette.highlight.r, card.palette.highlight.g, card.palette.highlight.b, 0.13)) : "transparent"
                border.color: disclosure.activeFocus ? (card.visualTheme?.focus ?? card.palette.highlight) : "transparent"
            }

            contentItem: RowLayout {
                spacing: Kirigami.Units.smallSpacing
                Kirigami.Icon {
                    Layout.preferredWidth: Kirigami.Units.iconSizes.small
                    Layout.preferredHeight: Kirigami.Units.iconSizes.small
                    source: card.view.iconSource(card.row?.providerId)
                    isMask: true
                    color: card.palette.text
                }
                Controls.Label {
                    Layout.fillWidth: true
                    text: card.row?.label ?? ""
                    wrapMode: Text.Wrap
                    textFormat: Text.PlainText
                    font.bold: true
                }
                Kirigami.Icon {
                    visible: card.hasDetails
                    source: card.showDetails ? "arrow-up" : "arrow-down"
                    isMask: true
                    color: card.palette.text
                    Layout.preferredWidth: Kirigami.Units.iconSizes.small
                    Layout.preferredHeight: Kirigami.Units.iconSizes.small
                }
            }
        }

        ColumnLayout {
            Layout.fillWidth: true
            Layout.leftMargin: Kirigami.Units.largeSpacing
            Layout.rightMargin: Kirigami.Units.largeSpacing
            Layout.bottomMargin: Kirigami.Units.largeSpacing
            visible: card.gemini || card.hasDetails || card.orderedMetrics.length > 0 || card.status.length > 0 || card.recovery ||
                card.neutral && Boolean(card.row?.fetchedAt)
            spacing: Kirigami.Units.smallSpacing

            ColumnLayout {
                Layout.fillWidth: true
                visible: card.gemini
                spacing: Kirigami.Units.smallSpacing

                RowLayout {
                    Layout.fillWidth: true
                    Controls.Label {
                        Layout.fillWidth: true
                        text: i18n("Gemini API")
                        font.pointSize: Kirigami.Theme.smallFont.pointSize
                        textFormat: Text.PlainText
                    }
                    Controls.ToolButton {
                        text: i18n("Project spend ↗")
                        Accessible.name: i18n("Open project spend in Google AI Studio")
                        Controls.ToolTip.visible: hovered
                        Controls.ToolTip.text: i18n("Select the same project in Google AI Studio.")
                        onClicked: Qt.openUrlExternally("https://aistudio.google.com/spend")
                    }
                }

                Controls.Label {
                    Layout.fillWidth: true
                    visible: text.length > 0
                    text: {
                        if (card.neutral)
                            return ""
                        if (card.headline)
                            return i18n("Highest recent usage · %1 · %2", card.headline.pool?.name ?? i18n("Model"),
                                card.view.metricValue(card.headline))
                        const messages = {
                            permission: i18n("Google Cloud denied access to the project quotas."),
                            project_required: i18n("Enter the Google Cloud project number in account settings."),
                            no_matching_data: i18n("No recent usage data"),
                            rate_limited: i18n("Rate limits are temporarily unavailable."),
                            unavailable: i18n("Rate limits are temporarily unavailable.")
                        }
                        return messages[card.row?.limitsStatus] ?? (card.row?.configuredLimits?.length
                            ? i18n("No recent usage data") : "")
                    }
                    color: card.headline ? card.valueColor(card.attentionSeverity) : card.palette.text
                    font.pointSize: Kirigami.Theme.smallFont.pointSize
                    textFormat: Text.PlainText
                    wrapMode: Text.Wrap
                }

                Controls.ToolButton {
                    visible: card.showDetails && card.orderedMetrics.length > 1
                    text: card.showGeminiUsage ? i18n("Hide recent usage")
                        : i18np("Show %1 more reading", "Show %1 more readings", card.orderedMetrics.length - 1)
                    onClicked: card.showGeminiUsage = !card.showGeminiUsage
                }

                Repeater {
                    model: card.showDetails && card.showGeminiUsage
                        ? card.orderedMetrics.filter(metric => metric.id !== card.headline?.id) : []
                    delegate: RowLayout {
                        required property var modelData
                        Layout.fillWidth: true
                        Controls.Label {
                            Layout.fillWidth: true
                            text: modelData.pool?.name ?? i18n("Model")
                            textFormat: Text.PlainText
                            font.pointSize: Kirigami.Theme.smallFont.pointSize
                            wrapMode: Text.Wrap
                        }
                        Controls.Label {
                            text: card.view.metricValue(modelData)
                            font.pointSize: Kirigami.Theme.smallFont.pointSize
                        }
                    }
                }

                GeminiQuotaDetails {
                    Layout.fillWidth: true
                    visible: card.showDetails && Boolean(card.row?.configuredLimits?.length)
                    limits: visible ? card.row.configuredLimits : []
                    truncated: card.row?.limitsTruncated === true
                }

                Controls.Label {
                    Layout.fillWidth: true
                    visible: card.showDetails && Boolean(card.row?.dataRefreshedAt)
                    text: visible ? i18n("Provider data as of %1", Qt.formatDateTime(new Date(card.row.dataRefreshedAt), "yyyy-MM-dd hh:mm")) : ""
                    font.pointSize: Kirigami.Theme.smallFont.pointSize
                    wrapMode: Text.Wrap
                }
            }

            Repeater {
                model: !card.gemini && !card.anthropic && card.showDetails ? (card.row?.configuredLimits ?? []) : []
                delegate: Controls.Label {
                    required property var modelData
                    Layout.fillWidth: true
                    textFormat: Text.PlainText
                    wrapMode: Text.Wrap
                    text: {
                        const value = Number(modelData.value).toLocaleString(Qt.locale())
                        return modelData.unit === "usd_month"
                            ? i18n("Usage-tier monthly cap · %1 USD", value)
                            : i18n("%1 · %2 %3", modelData.name, value, card.limitUnit(modelData.unit))
                    }
                }
            }
            Controls.Label {
                Layout.fillWidth: true
                visible: !card.gemini && !card.anthropic && card.showDetails && Boolean(card.row?.dataRefreshedAt)
                text: visible ? i18n("Provider data as of %1", Qt.formatDateTime(new Date(card.row.dataRefreshedAt), "yyyy-MM-dd hh:mm")) : ""
                wrapMode: Text.Wrap
            }
            Controls.Label {
                Layout.fillWidth: true
                visible: !card.gemini && !card.anthropic && card.showDetails && Boolean(card.row?.limitsStatus || card.row?.limitsTruncated)
                text: ({
                    permission: card.row?.providerId === "gemini-api" ? i18n("Google Cloud denied access to the project quotas.")
                        : i18n("This credential cannot read rate limits."),
                    project_required: i18n("Enter the Google Cloud project number in account settings."),
                    no_matching_data: i18n("Google Cloud has no recent matching quota usage."),
                    rate_limited: i18n("Rate limits are temporarily unavailable."),
                    unavailable: i18n("Rate limits are temporarily unavailable.")
                })[card.row?.limitsStatus] ?? i18n("Showing only some configured limits.")
                wrapMode: Text.Wrap
            }
            Repeater {
                model: !card.gemini ? card.orderedMetrics : []

                delegate: ColumnLayout {
                    id: metricRow
                    required property var modelData
                    required property int index
                    readonly property bool featured: modelData === card.headline
                    readonly property string severity: Presentation.quotaSeverity(modelData, card.view.shared.alertRules, card.neutral)
                    readonly property string reset: card.view.resetText(modelData.resetsAt, false)
                    readonly property string exactReset: card.showDetails ? card.view.resetText(modelData.resetsAt, true) : ""
                    Layout.fillWidth: true
                    visible: card.showDetails || index === 0 || featured
                    spacing: Kirigami.Units.smallSpacing

                    Controls.Label {
                        Layout.fillWidth: true
                        text: card.anthropic ? i18n("Monthly cost before credits")
                            : card.view.metricName(metricRow.modelData) || i18n("Usage")
                        textFormat: Text.PlainText
                        wrapMode: Text.Wrap
                    }
                    Controls.Label {
                        Layout.fillWidth: true
                        text: card.view.metricValue(metricRow.modelData)
                        color: card.valueColor(metricRow.severity)
                        font.family: metricRow.featured ? (card.visualTheme?.displayFamily || card.font.family) : card.font.family
                        font.pointSize: Kirigami.Theme.defaultFont.pointSize * (metricRow.featured ? 1.45 : 1)
                        font.bold: metricRow.featured
                        textFormat: Text.PlainText
                        wrapMode: Text.Wrap
                    }
                    Controls.ProgressBar {
                        id: meter
                        Layout.fillWidth: true
                        visible: Number.isFinite(metricRow.modelData.percentUsed)
                        value: visible ? metricRow.modelData.percentUsed / 100 : 0
                        Accessible.ignored: true
                        padding: 0

                        background: Rectangle {
                            implicitHeight: Math.max(4, Kirigami.Units.smallSpacing)
                            radius: height / 2
                            color: card.visualTheme?.surface2 ?? card.palette.button
                            border.color: card.visualTheme?.border ?? card.palette.mid
                        }
                        contentItem: Item {
                            Rectangle {
                                x: meter.mirrored ? parent.width - width : 0
                                width: parent.width * meter.position
                                height: parent.height
                                radius: height / 2
                                color: metricRow.severity === "ok"
                                    ? (card.visualTheme?.focus ?? card.palette.highlight)
                                    : card.valueColor(metricRow.severity)
                            }
                        }
                    }
                    Controls.Label {
                        Layout.fillWidth: true
                        visible: text.length > 0
                        text: [metricRow.reset, metricRow.exactReset].filter(Boolean).join(" · ")
                        font.pointSize: Kirigami.Theme.smallFont.pointSize
                        wrapMode: Text.Wrap
                    }
                }
            }

            ColumnLayout {
                Layout.fillWidth: true
                visible: card.anthropic
                spacing: Kirigami.Units.smallSpacing

                Controls.Label {
                    Layout.fillWidth: true
                    visible: card.anthropicCostPending
                    text: i18n("Waiting for the monthly cost report")
                    wrapMode: Text.Wrap
                }

                RowLayout {
                    Layout.fillWidth: true

                    Controls.Label {
                        Layout.fillWidth: true
                        visible: Boolean(card.anthropicCap) || (!card.neutral && card.showDetails)
                        objectName: "elfvisionAnthropicCap"
                        text: card.anthropicCap ? i18n("Usage-tier monthly cap · %1 USD",
                            Number(card.anthropicCap.value).toLocaleString(Qt.locale(), "f", 2))
                            : i18n("Monthly cap not reported")
                        font.pointSize: Kirigami.Theme.smallFont.pointSize
                        wrapMode: Text.Wrap
                    }
                    Item { Layout.fillWidth: true; visible: !card.anthropicCap && (card.neutral || !card.showDetails) }
                    Controls.ToolButton {
                        objectName: "elfvisionAnthropicCreditBalance"
                        text: i18n("Credit balance ↗")
                        Accessible.name: i18n("Open credit balance in Claude Console")
                        onClicked: Qt.openUrlExternally("https://platform.claude.com/settings/billing")
                    }
                }

                Controls.Label {
                    Layout.fillWidth: true
                    visible: card.showDetails && Boolean(card.row?.dataRefreshedAt)
                    text: visible ? i18n("Provider data as of %1", Qt.formatDateTime(new Date(card.row.dataRefreshedAt), "yyyy-MM-dd hh:mm")) : ""
                    font.pointSize: Kirigami.Theme.smallFont.pointSize
                    wrapMode: Text.Wrap
                }

                Controls.Label {
                    Layout.fillWidth: true
                    visible: card.showDetails && card.anthropicLimits.length > 0
                    text: i18n("Organization rate limits")
                    font.bold: true
                }

                Repeater {
                    model: !card.showDetails || !card.anthropic ? []
                        : card.showAllAnthropicLimits ? card.anthropicLimits : card.anthropicLimits.slice(0, 6)
                    delegate: RowLayout {
                        required property var modelData
                        objectName: "elfvisionAnthropicLimitGroup"
                        Layout.fillWidth: true
                        Controls.Label {
                            Layout.preferredWidth: Math.min(Kirigami.Units.gridUnit * 7, card.width * 0.34)
                            Layout.minimumWidth: 0
                            Layout.alignment: Qt.AlignTop
                            text: modelData.name
                            textFormat: Text.PlainText
                            wrapMode: Text.WrapAtWordBoundaryOrAnywhere
                            font.pointSize: Kirigami.Theme.smallFont.pointSize
                        }
                        Controls.Label {
                            Layout.fillWidth: true
                            Layout.minimumWidth: 0
                            text: modelData.limits.map(limit => i18n("%1 %2",
                                limit.values.map(value => value.toLocaleString(Qt.locale(), "f", 0)).join(" / "),
                                card.limitUnit(limit.unit))).join("  ·  ")
                            textFormat: Text.PlainText
                            horizontalAlignment: Text.AlignRight
                            wrapMode: Text.WrapAtWordBoundaryOrAnywhere
                            font.pointSize: Kirigami.Theme.smallFont.pointSize
                        }
                    }
                }

                Controls.Button {
                    objectName: "elfvisionAnthropicShowMore"
                    visible: card.showDetails && card.anthropicLimits.length > 6
                    text: card.showAllAnthropicLimits ? i18n("Show fewer model groups")
                        : i18np("Show %1 more model group", "Show %1 more model groups", card.anthropicLimits.length - 6)
                    onClicked: card.showAllAnthropicLimits = !card.showAllAnthropicLimits
                }

                Controls.Label {
                    Layout.fillWidth: true
                    visible: card.showDetails && Boolean(card.row?.limitsStatus || card.row?.limitsTruncated)
                    text: card.row?.limitsStatus === "permission" ? i18n("This credential cannot read rate limits.")
                        : card.row?.limitsStatus ? i18n("Rate limits are temporarily unavailable.")
                        : i18n("Showing only some configured limits.")
                    font.pointSize: Kirigami.Theme.smallFont.pointSize
                    wrapMode: Text.Wrap
                }
            }

            Controls.Label {
                Layout.fillWidth: true
                visible: card.status.length > 0 && (!card.gemini || card.neutral) && !card.anthropicCostPending
                text: card.attentionSeverity === "critical" ? i18n("! %1", card.status)
                    : card.attentionSeverity === "warning" ? i18n("▲ %1", card.status) : card.status
                color: card.valueColor(card.attentionSeverity)
                wrapMode: Text.Wrap
                textFormat: Text.PlainText
            }

            Controls.Label {
                Layout.fillWidth: true
                visible: text.length > 0
                text: card.row?.credentialState === "locked" ? (card.row.state === "auth_required"
                    ? i18n("Unlock the wallet, then restart the monitor in settings.")
                    : i18n("Unlock the wallet, then refresh."))
                    : card.neutral ? card.view.readingAge(Date.parse(card.row?.fetchedAt)) : ""
                font.pointSize: Kirigami.Theme.smallFont.pointSize
                wrapMode: Text.Wrap
            }
            Controls.Button {
                visible: card.recovery
                text: i18n("Manage account")
                Accessible.description: card.row?.label ?? ""
                onClicked: card.view.configure()
            }
        }
    }
}
