import QtQuick
import QtQuick.Controls as Controls
import QtQuick.Layouts
import org.kde.kirigami as Kirigami
import org.kde.plasma.plasmoid

ConfigPresentation {
    id: alerts

    function update(value) {
        client.apply({action: "alerts", value})
    }

    function changeRule(type, value) {
        update({alertRules: {thresholds: {[type]: value}}})
    }

    ColumnLayout {
        width: alerts.availableWidth
        spacing: Kirigami.Units.largeSpacing

        Kirigami.FormLayout {
            Layout.fillWidth: true

            Item {
                Kirigami.FormData.isSection: true
                Kirigami.FormData.label: i18n("Plasma notifications")
            }

            Controls.CheckBox {
                text: i18n("Show Plasma notifications")
                checked: Plasmoid.desktopNotifications
                onToggled: Plasmoid.desktopNotifications = checked
            }

            Controls.Button {
                text: i18n("Send test notification")
                onClicked: Plasmoid.testNotification()
            }

            Controls.Label {
                Layout.fillWidth: true
                wrapMode: Text.Wrap
                text: i18n("Changes on this page take effect immediately.")
            }
        }

        Kirigami.InlineMessage {
            Layout.fillWidth: true
            visible: !alerts.ready || !alerts.config.profile
            text: i18n("Open Accounts to start the configuration service and set up a profile for shared alert rules.")
        }

        Kirigami.InlineMessage {
            Layout.fillWidth: true
            visible: Boolean(alerts.client?.error)
            type: Kirigami.MessageType.Error
            text: i18n("Could not save alert rules. Review the current values and try again.")
        }

        Kirigami.FormLayout {
            Layout.fillWidth: true
            enabled: alerts.editable

            Item {
                Kirigami.FormData.isSection: true
                Kirigami.FormData.label: i18n("Monitor alerts")
            }

            Controls.CheckBox {
                text: i18n("Publish monitor alerts")
                checked: Boolean(alerts.config.terminalAlerts)
                onClicked: alerts.update({terminalAlerts: checked})
            }

            Controls.Label {
                Layout.fillWidth: true
                wrapMode: Text.Wrap
                text: i18n("Plasma banners require monitor alerts to be published.")
            }

            Controls.CheckBox {
                text: i18n("Connection alerts")
                checked: Boolean(alerts.config.alertRules?.connection)
                onClicked: alerts.update({alertRules: {connection: checked}})
            }

            Controls.SpinBox {
                Kirigami.FormData.label: i18n("Rearm margin (%)")
                from: 1
                to: 20
                value: alerts.config.alertRules?.hysteresis ?? 3
                editable: true
                onValueModified: alerts.update({alertRules: {hysteresis: value}})
            }

            Item {
                Kirigami.FormData.isSection: true
                Kirigami.FormData.label: i18n("Quota thresholds")
            }

            Repeater {
                model: [
                    {type: "session", label: i18n("Session")},
                    {type: "week", label: i18n("Week")},
                    {type: "month", label: i18n("Month")},
                    {type: "credits", label: i18n("Credits")}]

                delegate: ColumnLayout {
                    id: row
                    required property var modelData
                    readonly property var rule: alerts.config.alertRules?.thresholds?.[modelData.type] ?? ({})
                    readonly property string summary: !rule.enabled ? i18n("Off")
                        : rule.warningEnabled ? i18n("Warning at %1% · Critical at %2%", rule.warningPercent, rule.percent)
                            : i18n("Critical at %1%", rule.percent)

                    RowLayout {
                        Layout.fillWidth: true

                        Controls.ToolButton {
                            id: thresholdDetails
                            checkable: true
                            text: row.modelData.label
                            icon.name: checked ? "go-down" : "go-next"
                            Accessible.description: checked ? i18n("Expanded") : row.summary
                        }

                        Controls.Label {
                            Layout.fillWidth: true
                            text: row.summary
                            wrapMode: Text.Wrap
                        }
                    }

                    ColumnLayout {
                        Layout.fillWidth: true
                        Layout.leftMargin: Kirigami.Units.largeSpacing
                        visible: thresholdDetails.checked

                        Controls.CheckBox {
                            text: i18n("Quota alert")
                            checked: Boolean(row.rule.enabled)
                            onClicked: alerts.changeRule(row.modelData.type, {enabled: checked})
                        }

                        RowLayout {
                            Controls.Label {
                                text: i18n("Critical (%)")
                            }
                            Controls.SpinBox {
                                Accessible.name: i18n("Critical threshold")
                                from: row.rule.warningEnabled ? (row.rule.warningPercent ?? 80) + 1 : 1
                                to: 100
                                value: row.rule.percent ?? 95
                                editable: true
                                enabled: Boolean(row.rule.enabled)
                                onValueModified: alerts.changeRule(row.modelData.type, {percent: value})
                            }
                        }

                        RowLayout {
                            Controls.CheckBox {
                                text: i18n("Warning (%)")
                                checked: Boolean(row.rule.warningEnabled)
                                enabled: Boolean(row.rule.enabled) && (row.rule.percent ?? 95) > 1
                                onClicked: alerts.changeRule(row.modelData.type, {warningEnabled: checked,
                                    warningPercent: Math.min(row.rule.warningPercent ?? 80, (row.rule.percent ?? 95) - 1)})
                            }
                            Controls.SpinBox {
                                Accessible.name: i18n("Warning threshold")
                                from: 1
                                to: Math.max(1, (row.rule.percent ?? 95) - 1)
                                value: row.rule.warningPercent ?? 80
                                editable: true
                                enabled: Boolean(row.rule.enabled && row.rule.warningEnabled)
                                onValueModified: alerts.changeRule(row.modelData.type, {warningPercent: value})
                            }
                        }
                    }
                }
            }
        }
    }
}
