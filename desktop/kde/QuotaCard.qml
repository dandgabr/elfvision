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
    readonly property bool recovery: Boolean(row?.credentialState) || row?.state === "auth_required"
    readonly property bool hasDetails: orderedMetrics.some((metric, index) =>
        index > 0 && metric !== headline || Boolean(view.resetText(metric.resetsAt, true)))
    readonly property bool showDetails: hasDetails && Presentation.cardExpanded(view.autoOpen ?? false,
        attention?.priority >= 2, attentionState, manualDisclosure)
    property var manualDisclosure: null

    onAttentionStateChanged: {
        if (manualDisclosure && manualDisclosure.state !== attentionState)
            manualDisclosure = null
    }

    function valueColor(level) {
        return level === "critical" ? (visualTheme?.danger ?? Kirigami.Theme.negativeTextColor)
            : level === "warning" ? (visualTheme?.warn ?? Kirigami.Theme.neutralTextColor) : palette.text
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
            visible: card.orderedMetrics.length > 0 || card.status.length > 0 || card.recovery ||
                card.neutral && Boolean(card.row?.fetchedAt)
            spacing: Kirigami.Units.smallSpacing

            Repeater {
                model: card.orderedMetrics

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
                        text: card.view.metricName(metricRow.modelData) || i18n("Usage")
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

            Controls.Label {
                Layout.fillWidth: true
                visible: card.status.length > 0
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
