import QtQuick
import QtQuick.Controls as Controls
import QtQuick.Layouts
import org.kde.kirigami as Kirigami
import org.kde.plasma.plasmoid

ConfigPresentation {
    id: page

    property bool unsavedChanges: false

    useService: false

    function saveConfig() {
        if (unsavedChanges) {
            for (const key of presentationKeys)
                Plasmoid.configuration[key] = page["cfg_" + key + "Default"]
            unsavedChanges = false
        }
        syncOtherDrafts()
    }

    ColumnLayout {
        width: page.availableWidth
        spacing: Kirigami.Units.largeSpacing

        Kirigami.FormLayout {
            Layout.fillWidth: true

            Controls.Label {
                Kirigami.FormData.label: i18n("Version")
                text: Plasmoid.version || i18n("Unknown")
            }

            Controls.Label {
                Kirigami.FormData.label: i18n("License")
                text: "AGPL-3.0-or-later"
            }

            Controls.Button {
                text: i18n("Project website")
                icon.name: "internet-web-browser"
                onClicked: Qt.openUrlExternally("https://github.com/dandgabr/elfvision")
            }

            Controls.Button {
                text: i18n("Report an issue")
                icon.name: "tools-report-bug"
                onClicked: Qt.openUrlExternally("https://github.com/dandgabr/elfvision/issues")
            }

            Controls.Button {
                text: i18n("Diagnostics guide")
                icon.name: "help-contents"
                onClicked: Plasmoid.openDiagnostics()
            }
        }

        Kirigami.Separator { Layout.fillWidth: true }

        Controls.Button {
            id: restoreButton
            text: i18n("Restore presentation")
            icon.name: "edit-undo"
            onClicked: restore.open()
        }

        Kirigami.InlineMessage {
            Layout.fillWidth: true
            visible: page.unsavedChanges
            text: i18n("Select Apply to restore the presentation defaults.")
        }
    }

    Controls.Dialog {
        id: restore
        title: i18n("Restore presentation?")
        modal: true
        anchors.centerIn: Controls.Overlay.overlay
        width: Math.min(page.availableWidth, Kirigami.Units.gridUnit * 24)
        standardButtons: Controls.Dialog.Ok | Controls.Dialog.Cancel
        onAccepted: page.unsavedChanges = true
        onClosed: restoreButton.forceActiveFocus()

        contentItem: Controls.Label {
            wrapMode: Text.Wrap
            text: i18n("Restore this widget’s indicator, quota window, theme and effects, including the Live and Demo account selections and card order. This restores presentation only. Accounts, credentials, alert rules, shared color and clock settings, and monitoring are preserved.")
        }
    }
}
