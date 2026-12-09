import QtQuick
import QtQuick.Controls as Controls
import QtQuick.Layouts
import org.kde.kirigami as Kirigami

ConfigPresentation {
    id: page
    objectName: "elfvisionIndicatorSettings"

    readonly property bool manual: (demoList ? cfg_barDemoMode : cfg_barLiveMode) === "manual"
    readonly property var selection: ids(demoList ? cfg_barDemoIds : cfg_barLiveIds)
    readonly property var ordered: orderAccounts(accounts, selection)
    readonly property var selected: ordered.filter(account => selection.includes(account.id))

    editKeys: ["barCount", "barCompact", "barMetric", "barLiveMode", "barDemoMode", "barLiveIds", "barDemoIds"]

    function setSelection(order, accountId) {
        const json = JSON.stringify(order)
        if (demoList)
            cfg_barDemoIds = json
        else
            cfg_barLiveIds = json
        Qt.callLater(() => {
            for (let index = 0; index < accountRows.count; index++) {
                const row = accountRows.itemAt(index)
                if (row?.modelData?.id === accountId) {
                    row.restoreFocus()
                    break
                }
            }
        })
    }

    ColumnLayout {
        width: page.availableWidth
        spacing: Kirigami.Units.largeSpacing

        Kirigami.FormLayout {
            Layout.fillWidth: true

            Controls.SpinBox {
                objectName: "elfvisionMaximumAccounts"
                Kirigami.FormData.label: i18n("Maximum accounts")
                Accessible.name: i18n("Maximum accounts")
                from: 1
                to: 5
                value: page.cfg_barCount
                onValueModified: page.cfg_barCount = value
            }

            Controls.ComboBox {
                objectName: "elfvisionPresentationSource"
                Kirigami.FormData.label: i18n("Account list")
                model: [i18n("Live accounts"), i18n("Demo accounts")]
                currentIndex: page.demoList ? 1 : 0
                onActivated: index => { page.demoList = index === 1 }
            }

            Controls.ComboBox {
                objectName: "elfvisionIndicatorSelection"
                Kirigami.FormData.label: i18n("Accounts shown")
                model: [i18n("Automatic"), i18n("Manual")]
                currentIndex: page.manual ? 1 : 0
                onActivated: index => {
                    const mode = index === 1 ? "manual" : "auto"
                    if (page.demoList)
                        page.cfg_barDemoMode = mode
                    else
                        page.cfg_barLiveMode = mode
                }
            }

            Controls.Label {
                Layout.fillWidth: true
                Kirigami.FormData.label: i18n("Example preview")
                wrapMode: Text.Wrap
                textFormat: Text.PlainText
                text: {
                    const active = page.accounts.filter(account => page.demoList
                        ? (page.config.demo?.connected ?? []).includes(account.id) : !account.paused)
                    const activeIds = new Set(active.map(account => account.id))
                    const chosen = page.selected.filter(account => activeIds.has(account.id))
                    const preview = page.manual && chosen.length ? chosen : active
                    const names = preview.slice(0, page.cfg_barCount).map(account => account.label)
                    const usage = i18n("%1%", 42)
                    const reading = page.cfg_barCompact === "always" ? usage
                        : i18n("%1 %2", metricBox.currentText, usage)
                    if (!names.length)
                        names.push(i18n("Example account"))
                    return names.map(name => i18n("%1 · %2", name, reading)).join("   ")
                }
            }
        }

        Kirigami.InlineMessage {
            Layout.fillWidth: true
            visible: !page.ordered.length
            text: i18n("Account names are unavailable. Open Accounts to set up a profile or start the configuration service.")
            actions: page.inlineEditor ? [accountsAction] : []
        }

        Kirigami.Action {
            id: accountsAction
            text: i18n("Configure accounts")
            onTriggered: page.accountsRequested()
        }

        ColumnLayout {
            Layout.fillWidth: true
            visible: page.manual && page.ordered.length > 0
            spacing: Kirigami.Units.smallSpacing

            Controls.Label {
                Layout.fillWidth: true
                text: i18n("Choose accounts and move them into display order. With no selection, the indicator chooses automatically.")
                wrapMode: Text.Wrap
            }

            Repeater {
                id: accountRows
                model: page.ordered

                delegate: RowLayout {
                    id: accountRow
                    required property var modelData
                    readonly property string accountId: modelData.id
                    readonly property int rank: page.selected.findIndex(account => account.id === accountId)

                    function restoreFocus() {
                        selectedBox.forceActiveFocus()
                    }

                    function move(delta) {
                        const available = page.selected.map(account => account.id)
                        const inactive = page.selection.filter(id => !available.includes(id))
                        page.setSelection(page.moveId(available, rank, delta).concat(inactive), accountId)
                    }

                    Controls.CheckBox {
                        id: selectedBox
                        Layout.fillWidth: true
                        text: accountRow.modelData.label
                        checked: accountRow.rank >= 0
                        onToggled: {
                            const orderedIds = page.selection.filter(id => id !== accountRow.accountId)
                            if (checked)
                                orderedIds.push(accountRow.accountId)
                            page.setSelection(orderedIds, accountRow.accountId)
                        }
                    }

                    Controls.ToolButton {
                        icon.name: "go-up"
                        text: i18n("Move %1 up", accountRow.modelData.label)
                        display: Controls.AbstractButton.IconOnly
                        enabled: accountRow.rank > 0
                        opacity: accountRow.rank >= 0 ? 1 : 0
                        Controls.ToolTip.text: text
                        Controls.ToolTip.visible: enabled && (hovered || visualFocus)
                        Controls.ToolTip.delay: Kirigami.Units.toolTipDelay
                        onClicked: accountRow.move(-1)
                    }

                    Controls.ToolButton {
                        icon.name: "go-down"
                        text: i18n("Move %1 down", accountRow.modelData.label)
                        display: Controls.AbstractButton.IconOnly
                        enabled: accountRow.rank >= 0 && accountRow.rank < page.selected.length - 1
                        opacity: accountRow.rank >= 0 ? 1 : 0
                        Controls.ToolTip.text: text
                        Controls.ToolTip.visible: enabled && (hovered || visualFocus)
                        Controls.ToolTip.delay: Kirigami.Units.toolTipDelay
                        onClicked: accountRow.move(1)
                    }
                }
            }
        }

        Kirigami.FormLayout {
            Layout.fillWidth: true

            Controls.ComboBox {
                id: metricBox
                Kirigami.FormData.label: i18n("Featured metric")
                model: page.metrics
                textRole: "label"
                valueRole: "key"
                currentIndex: Math.max(0, page.metrics.findIndex(item => item.key === page.cfg_barMetric))
                onActivated: page.cfg_barMetric = currentValue
            }

            Controls.ComboBox {
                Kirigami.FormData.label: i18n("Compact display")
                readonly property var choices: ["auto", "always", "never"]
                model: [i18n("Automatic"), i18n("Always"), i18n("Never")]
                currentIndex: Math.max(0, choices.indexOf(page.cfg_barCompact))
                onActivated: index => { page.cfg_barCompact = choices[index] }
            }
        }

        Controls.Label {
            Layout.fillWidth: true
            text: i18n("To move the indicator, enter Edit Mode from the Plasma panel menu.")
            wrapMode: Text.Wrap
        }
    }
}
