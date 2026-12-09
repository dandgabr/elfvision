import QtQuick
import QtQuick.Controls as Controls
import QtQuick.Layouts
import org.kde.kirigami as Kirigami
import "presentation.mjs" as Presentation

Controls.Pane {
    id: card
    required property var row
    required property var view
    readonly property var orderedMetrics: Presentation.cardMetrics(row?.metrics ?? [], view.shared.alertRules)
    readonly property var headline: orderedMetrics[0] ?? null
    readonly property var metrics: orderedMetrics.slice(1)
    readonly property bool neutral: row?.freshness !== "fresh" || row?.state !== "ok"
    readonly property string severity: Presentation.quotaSeverity(headline, view.shared.alertRules, neutral)
    readonly property var attentionMetric: Presentation.headlineMetric(row?.metrics ?? [], view.shared.alertRules)
    readonly property string attentionSeverity: Presentation.quotaSeverity(attentionMetric, view.shared.alertRules, neutral)
    readonly property string status: {
        const message = row ? view.statusText(row) : ""
        const window = attentionSeverity !== "ok" && attentionMetric !== headline ? view.metricName(attentionMetric) : ""
        return message && window ? i18n("%1 · %2", window, message) : message
    }
    readonly property bool recovery: Boolean(row?.credentialState) || row?.state === "auth_required"
    readonly property string exactReset: headline ? view.resetText(headline.resetsAt, true) : ""
    readonly property bool hasDetails: metrics.length > 0 || Boolean(exactReset)

    function valueColor(level) {
        return level === "critical" ? Kirigami.Theme.negativeTextColor
            : level === "warning" ? Kirigami.Theme.neutralTextColor : palette.text
    }

    padding: 0
    background: Rectangle {
        radius: Kirigami.Units.cornerRadius
        color: card.palette.base
        border.color: Qt.tint(card.palette.base, Qt.rgba(card.palette.text.r, card.palette.text.g, card.palette.text.b, 0.24))
    }

    contentItem: ColumnLayout {
        spacing: Kirigami.Units.smallSpacing

        Controls.ItemDelegate {
            id: disclosure
            objectName: "elfvisionQuotaDisclosure"
            Layout.fillWidth: true
            padding: Kirigami.Units.largeSpacing
            checkable: card.hasDetails
            focusPolicy: card.hasDetails ? Qt.StrongFocus : Qt.NoFocus
            hoverEnabled: card.hasDetails
            Accessible.name: [card.row?.label, card.headline ? card.view.metricName(card.headline) : "",
                card.headline ? card.view.metricValue(card.headline) : "", card.status]
                .filter(Boolean).join(" · ")
            Accessible.description: !card.hasDetails ? ""
                : checked ? i18n("Hide quota details") : i18n("Show quota details")
            background: Rectangle {
                radius: Kirigami.Units.cornerRadius
                color: disclosure.activeFocus || disclosure.hovered ? Qt.tint(card.palette.base, Qt.rgba(
                    card.palette.highlight.r, card.palette.highlight.g, card.palette.highlight.b, 0.13)) : "transparent"
                border.color: disclosure.activeFocus ? card.palette.highlight : "transparent"
            }

            contentItem: ColumnLayout {
                spacing: Kirigami.Units.smallSpacing

                RowLayout {
                    Layout.fillWidth: true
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
                        source: disclosure.checked ? "arrow-up" : "arrow-down"
                        Layout.preferredWidth: Kirigami.Units.iconSizes.small
                        Layout.preferredHeight: Kirigami.Units.iconSizes.small
                    }
                }

                Controls.Label {
                    Layout.fillWidth: true
                    visible: Boolean(card.headline)
                    text: card.headline ? card.view.metricValue(card.headline) : ""
                    color: card.valueColor(card.severity)
                    font.pointSize: Kirigami.Theme.defaultFont.pointSize * 1.45
                    font.bold: true
                    wrapMode: Text.Wrap
                    textFormat: Text.PlainText
                }

                Controls.Label {
                    Layout.fillWidth: true
                    visible: text.length > 0
                    text: card.headline ? [card.view.metricName(card.headline),
                        card.view.resetText(card.headline.resetsAt, false)].filter(Boolean).join(" · ") : ""
                    font: Kirigami.Theme.smallFont
                    wrapMode: Text.Wrap
                    textFormat: Text.PlainText
                }

                Controls.ProgressBar {
                    Layout.fillWidth: true
                    visible: Number.isFinite(card.headline?.percentUsed)
                    value: visible ? card.headline.percentUsed / 100 : 0
                    Accessible.ignored: true
                }

                Controls.Label {
                    Layout.fillWidth: true
                    visible: card.status.length > 0
                    text: card.attentionSeverity !== "ok" ? i18n("▲ %1", card.status) : card.status
                    color: card.valueColor(card.attentionSeverity)
                    wrapMode: Text.Wrap
                    textFormat: Text.PlainText
                }
            }
        }

        ColumnLayout {
            Layout.fillWidth: true
            Layout.leftMargin: Kirigami.Units.largeSpacing
            Layout.rightMargin: Kirigami.Units.largeSpacing
            Layout.bottomMargin: Kirigami.Units.largeSpacing
            visible: card.hasDetails && disclosure.checked

            Controls.Label {
                Layout.fillWidth: true
                visible: card.exactReset.length > 0
                text: card.exactReset
                wrapMode: Text.Wrap
                font: Kirigami.Theme.smallFont
            }

            Repeater {
                model: disclosure.checked ? card.metrics : []

                delegate: ColumnLayout {
                    required property var modelData
                    Layout.fillWidth: true

                    RowLayout {
                        Layout.fillWidth: true
                        Controls.Label {
                            Layout.fillWidth: true
                            text: card.view.metricName(modelData) || i18n("Usage")
                            textFormat: Text.PlainText
                            wrapMode: Text.Wrap
                        }
                        Controls.Label {
                            text: card.view.metricValue(modelData)
                            font.bold: true
                        }
                    }
                    Controls.ProgressBar {
                        Layout.fillWidth: true
                        visible: Number.isFinite(modelData.percentUsed)
                        value: visible ? modelData.percentUsed / 100 : 0
                        Accessible.ignored: true
                    }
                    Controls.Label {
                        Layout.fillWidth: true
                        visible: text.length > 0
                        text: card.view.resetText(modelData.resetsAt, true)
                        font: Kirigami.Theme.smallFont
                        wrapMode: Text.Wrap
                    }
                }
            }
        }

        RowLayout {
            Layout.fillWidth: true
            Layout.leftMargin: Kirigami.Units.largeSpacing
            Layout.rightMargin: Kirigami.Units.largeSpacing
            Layout.bottomMargin: Kirigami.Units.largeSpacing
            visible: card.recovery || card.neutral && Boolean(card.row?.fetchedAt)

            Controls.Label {
                Layout.fillWidth: true
                text: card.row?.credentialState === "locked" ? (card.row.state === "auth_required"
                    ? i18n("Unlock the wallet, then restart the monitor in settings.")
                    : i18n("Unlock the wallet, then refresh."))
                    : card.neutral ? card.view.readingAge(Date.parse(card.row?.fetchedAt)) : ""
                font: Kirigami.Theme.smallFont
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
