import QtQuick
import QtQuick.Controls as Controls
import QtQuick.Layouts
import org.kde.kirigami as Kirigami

ConfigPresentation {
    id: page
    objectName: "elfvisionPopupSettings"

    readonly property var hidden: ids(demoList ? cfg_popupDemoHidden : cfg_popupLiveHidden)
    readonly property var ordered: orderAccounts(accounts, ids(demoList ? cfg_popupDemoOrder : cfg_popupLiveOrder))

    editKeys: ["popupLiveOrder", "popupDemoOrder", "popupLiveHidden", "popupDemoHidden", "popupWidth",
        "popupMaxHeight", "resetFormat", "popupMetric", "autoOpen"]

    function setCardVisible(accountId, visible) {
        const current = hidden.filter(id => id !== accountId)
        if (!visible)
            current.push(accountId)
        if (demoList)
            cfg_popupDemoHidden = JSON.stringify(current)
        else
            cfg_popupLiveHidden = JSON.stringify(current)
    }

    function moveCard(index, delta) {
        const order = ordered.map(account => account.id)
        const current = moveId(order, index, delta)
        if (demoList)
            cfg_popupDemoOrder = JSON.stringify(current)
        else
            cfg_popupLiveOrder = JSON.stringify(current)
        Qt.callLater(() => cardRows.itemAt(index + delta)?.restoreFocus())
    }

    ColumnLayout {
        width: page.availableWidth
        spacing: Kirigami.Units.largeSpacing

        Kirigami.FormLayout {
            Layout.fillWidth: true

            Controls.ComboBox {
                objectName: "elfvisionPresentationSource"
                Kirigami.FormData.label: i18n("Account list")
                model: [i18n("Live accounts"), i18n("Demo accounts")]
                currentIndex: page.demoList ? 1 : 0
                onActivated: index => { page.demoList = index === 1 }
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

        Controls.Label {
            Layout.fillWidth: true
            visible: page.ordered.length > 0
            text: i18n("Choose which cards to show and move them into display order.")
            wrapMode: Text.Wrap
        }

        Repeater {
            id: cardRows
            model: page.ordered

            delegate: RowLayout {
                id: cardRow
                required property var modelData
                required property int index
                Layout.fillWidth: true

                function restoreFocus() {
                    visibleBox.forceActiveFocus()
                }

                Controls.CheckBox {
                    id: visibleBox
                    Layout.fillWidth: true
                    text: cardRow.modelData.label
                    checked: !page.hidden.includes(cardRow.modelData.id)
                    onToggled: page.setCardVisible(cardRow.modelData.id, checked)
                }

                Controls.ToolButton {
                    icon.name: "go-up"
                    text: i18n("Move %1 up", cardRow.modelData.label)
                    display: Controls.AbstractButton.IconOnly
                    enabled: cardRow.index > 0
                    Controls.ToolTip.text: text
                    Controls.ToolTip.visible: hovered || visualFocus
                    Controls.ToolTip.delay: Kirigami.Units.toolTipDelay
                    onClicked: page.moveCard(cardRow.index, -1)
                }

                Controls.ToolButton {
                    icon.name: "go-down"
                    text: i18n("Move %1 down", cardRow.modelData.label)
                    display: Controls.AbstractButton.IconOnly
                    enabled: cardRow.index < page.ordered.length - 1
                    Controls.ToolTip.text: text
                    Controls.ToolTip.visible: hovered || visualFocus
                    Controls.ToolTip.delay: Kirigami.Units.toolTipDelay
                    onClicked: page.moveCard(cardRow.index, 1)
                }
            }
        }

        Kirigami.FormLayout {
            Layout.fillWidth: true

            Item {
                Kirigami.FormData.isSection: true
                Kirigami.FormData.label: i18n("Size and behavior")
            }

            Controls.CheckBox {
                id: automaticWidth
                text: i18n("Automatic width")
                checked: page.cfg_popupWidth === 0
                onToggled: page.cfg_popupWidth = checked ? 0 : widthBox.value
            }

            Controls.SpinBox {
                id: widthBox
                Kirigami.FormData.label: i18n("Width (pixels)")
                enabled: !automaticWidth.checked
                from: 300
                to: 900
                editable: true
                value: page.cfg_popupWidth || 420
                onValueModified: page.cfg_popupWidth = value
            }

            Controls.CheckBox {
                id: automaticHeight
                text: i18n("Automatic maximum height")
                checked: page.cfg_popupMaxHeight === 0
                onToggled: page.cfg_popupMaxHeight = checked ? 0 : heightBox.value
            }

            Controls.SpinBox {
                id: heightBox
                Kirigami.FormData.label: i18n("Maximum height (pixels)")
                enabled: !automaticHeight.checked
                from: 300
                to: 1200
                editable: true
                value: page.cfg_popupMaxHeight || 600
                onValueModified: page.cfg_popupMaxHeight = value
            }

            Controls.ComboBox {
                Kirigami.FormData.label: i18n("Reset countdown")
                model: [i18n("Short"), i18n("Long")]
                currentIndex: page.cfg_resetFormat === "long" ? 1 : 0
                onActivated: index => { page.cfg_resetFormat = index === 1 ? "long" : "short" }
            }

            Controls.ComboBox {
                Kirigami.FormData.label: i18n("Featured metric")
                model: page.metrics
                textRole: "label"
                valueRole: "key"
                currentIndex: Math.max(0, page.metrics.findIndex(item => item.key === page.cfg_popupMetric))
                onActivated: page.cfg_popupMetric = currentValue
            }

            Controls.CheckBox {
                text: i18n("Expand cards that need attention")
                checked: page.cfg_autoOpen
                onToggled: page.cfg_autoOpen = checked
            }
        }
    }
}
