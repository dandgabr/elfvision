import QtQuick
import QtQuick.Controls as Controls
import QtQuick.Layouts
import org.kde.kirigami as Kirigami
import org.kde.plasma.plasmoid

Controls.ScrollView {
    id: page

    property string title
    property bool cfg_demo
    property bool cfg_demoDefault
    property string cfg_profile
    property string cfg_profileDefault
    property var client
    readonly property var config: client?.configuration ?? ({})
    readonly property var op: client?.operation ?? ({})
    readonly property bool profileAvailable: Boolean(config.profile)
    readonly property bool ready: client?.state === "ready"
    readonly property bool editable: ready && profileAvailable && !client.busy
    readonly property string monitorMode: config.mode || ""
    readonly property bool accountOperationActive: ["pending", "input", "authorize"].includes(op.state)
    property bool importPending
    property int importedAccounts: -1
    property var confirmedRequest
    property bool confirmedOperation
    property string confirmationText
    property var renameRequest
    property var vaultRequest
    property string observedMode
    property string seenVaultOperation

    contentWidth: availableWidth
    implicitWidth: Kirigami.Units.gridUnit * 30
    implicitHeight: Kirigami.Units.gridUnit * 22

    function capture(request) {
        return Object.assign({revision: config.revision}, request)
    }

    function confirm(text, request, operation = true) {
        confirmationText = text
        confirmedRequest = capture(request)
        confirmedOperation = operation
        confirmation.open()
    }

    function rename(connector, mode) {
        renameRequest = capture({action: "rename", connector: connector.id, mode})
        labelInput.text = connector.label
        renameDialog.open()
    }

    function vaults(request) {
        vaultRequest = capture(request)
        client.begin({action: "vaults"})
    }

    function monitor(mode) {
        // The service reports its active monitor before the widget mode changes.
        client.apply({action: "monitor", mode})
    }

    onAccountOperationActiveChanged: {
        if (accountOperationActive && contentItem)
            contentItem.contentY = 0
    }

    function statusText() {
        switch (client?.state) {
        case "service_absent": return i18n("The local configuration service is stopped.")
        case "ipc_incompatible": return i18n("The local configuration service is incompatible.")
        case "ipc_unavailable": return i18n("A private D-Bus session is required to connect to the configuration service.")
        default: return i18n("Connecting to the configuration service…")
        }
    }

    function errorText(code) {
        switch (code) {
        case "launch_failed": return i18n("Could not start the local configuration service. Check that elfvision is installed and available on PATH.")
        case "stale_revision": return i18n("The configuration changed. Review the latest settings and try again.")
        case "invalid_input": return i18n("Review the values you entered and try again.")
        case "oauth_config_missing": return i18n("Set the OAuth client for this provider before connecting.")
        case "browser_failed": return i18n("Could not open the provider sign-in page.")
        case "invalid_key": return i18n("The API key has an invalid format.")
        case "terms_required": return i18n("Acknowledge the provider’s terms to continue.")
        case "legacy_active": return i18n("Stop the previous monitoring service before editing this profile.")
        case "legacy_schema_missing": return i18n("The GNOME configuration schema is unavailable. Install the Elfvision GNOME extension or create a local profile.")
        case "profile_missing": return i18n("Create or migrate a profile first.")
        default: return i18n("The service could not complete the request (%1).", code)
        }
    }

    Component.onCompleted: {
        client = Plasmoid.configClient(page)
        if (visible)
            client.open()
    }

    onVisibleChanged: {
        if (!client)
            return
        if (visible) {
            client.open()
        } else {
            secretInput.clear()
            confirmedRequest = null
            vaultRequest = null
            importPending = false
            client.close()
        }
    }

    Connections {
        target: page.client
        ignoreUnknownSignals: true

        function onOwnerChanged() {
            page.confirmedRequest = null
            page.renameRequest = null
            page.vaultRequest = null
            page.importPending = false
            page.importedAccounts = -1
            confirmation.close()
            renameDialog.close()
            vaultDialog.close()
        }

        function onChanged() {
            const config = page.config
            if (page.importPending && page.client.error) {
                page.importPending = false
            } else if (page.importPending && config.profile) {
                page.importedAccounts = config.connectors.length
                page.importPending = false
            }
            if (config.profile && page.cfg_profile !== config.profile)
                page.cfg_profile = config.profile
            const mode = config.mode || ""
            if (mode !== page.observedMode) {
                page.observedMode = mode
                if (mode)
                    page.cfg_demo = mode === "demo"
            }
            const operation = page.op
            if (operation.state === "succeeded" && operation.result?.result === "vaults"
                    && page.vaultRequest && page.seenVaultOperation !== operation.id) {
                page.seenVaultOperation = operation.id
                collectionPicker.model = operation.result.collections ?? []
                if (page.vaultRequest.action)
                    vaultDialog.open()
            }
            if (operation.state !== "input" && operation.state !== "authorize")
                secretInput.clear()
        }
    }

    ColumnLayout {
        width: page.availableWidth
        spacing: Kirigami.Units.largeSpacing

        Controls.Label {
            Layout.fillWidth: true
            visible: !page.ready
            text: page.statusText()
            wrapMode: Text.Wrap
        }

        Controls.Button {
            visible: page.client?.state === "service_absent"
            text: i18n("Start configuration service")
            onClicked: page.client.launch()
        }

        Kirigami.InlineMessage {
            Layout.fillWidth: true
            visible: Boolean(page.client?.error)
            type: Kirigami.MessageType.Error
            text: visible ? page.errorText(page.client.error) : ""
        }

        Kirigami.FormLayout {
            Layout.fillWidth: true
            visible: page.accountOperationActive

            Controls.Label {
                Layout.fillWidth: true
                Kirigami.FormData.label: i18n("Account operation")
                text: page.op.state === "authorize" ? i18n("Sign in using your browser. Paste the authorization response here if prompted.")
                    : page.op.state === "input" ? i18n("Enter the requested credential.") : i18n("Working…")
                wrapMode: Text.Wrap
            }

            Controls.Button {
                visible: page.op.state === "authorize"
                text: i18n("Open sign-in page")
                onClicked: page.client.authorize()
            }

            Controls.TextField {
                id: secretInput
                Layout.fillWidth: true
                visible: page.op.state === "input" || page.op.state === "authorize"
                Kirigami.FormData.label: page.op.kind === "key" ? i18n("API key")
                    : page.op.kind === "oauth-client" ? i18n("OAuth client ID or JSON") : i18n("Authorization response")
                echoMode: TextInput.Password
                inputMethodHints: Qt.ImhHiddenText | Qt.ImhSensitiveData | Qt.ImhNoPredictiveText
                maximumLength: 8192
                onAccepted: submitButton.clicked()
            }

            RowLayout {
                Controls.Button {
                    id: submitButton
                    visible: secretInput.visible
                    enabled: secretInput.length > 0
                    text: i18n("Submit")
                    onClicked: {
                        page.client.submit(secretInput.text)
                        secretInput.clear()
                    }
                }
                Controls.Button {
                    text: i18n("Cancel operation")
                    onClicked: {
                        secretInput.clear()
                        page.client.cancel()
                    }
                }
            }
        }

        Controls.Label {
            Layout.fillWidth: true
            visible: page.op.state === "succeeded" && page.vaultRequest && !page.vaultRequest.action
                && page.op.result?.result === "vaults"
            text: visible ? i18n("Available vaults: %1", (page.op.result.collections ?? []).join(", ") || i18n("None")) : ""
            wrapMode: Text.Wrap
            textFormat: Text.PlainText
        }

        Controls.TabBar {
            id: section
            Layout.fillWidth: true
            visible: page.ready

            Controls.TabButton { text: i18n("Accounts") }
            Controls.TabButton {
                text: i18n("Alerts")
                enabled: page.profileAvailable
            }
            Controls.TabButton {
                text: i18n("Appearance")
                enabled: page.profileAvailable
            }
        }

        ColumnLayout {
            Layout.fillWidth: true
            visible: page.ready && section.currentIndex === 0
            spacing: Kirigami.Units.largeSpacing

            Kirigami.Heading {
                level: 2
                text: i18n("Live accounts")
            }

            ColumnLayout {
                Layout.fillWidth: true
                visible: !page.profileAvailable
                enabled: !page.client?.busy

                Controls.Label {
                    Layout.fillWidth: true
                    text: i18n("Create a local profile to connect Live accounts, or import your settings from GNOME.")
                    wrapMode: Text.Wrap
                }

                Flow {
                    Layout.fillWidth: true
                    spacing: Kirigami.Units.smallSpacing

                    Controls.Button {
                        text: i18n("Create profile")
                        highlighted: true
                        onClicked: page.client.apply({action: "create"})
                    }

                    Controls.Button {
                        text: i18n("Import GNOME profile")
                        onClicked: page.confirm(
                            i18n("Import settings from the existing GNOME profile into a new local profile?"),
                            {action: "migrate", confirm: true}, false)
                    }
                }
            }

            Kirigami.InlineMessage {
                Layout.fillWidth: true
                visible: page.importedAccounts >= 0
                type: Kirigami.MessageType.Positive
                text: visible ? i18np("Imported %1 Live account.", "Imported %1 Live accounts.", page.importedAccounts) : ""
            }

            ConfigAccounts {
                Layout.fillWidth: true
                visible: page.profileAvailable
                enabled: page.editable
                settingsPage: page
                demo: false
            }

            Kirigami.Separator { Layout.fillWidth: true }

            RowLayout {
                Layout.fillWidth: true

                Controls.Label {
                    Layout.fillWidth: true
                    text: page.monitorMode === "live" ? i18n("Live monitor is running")
                        : page.monitorMode === "demo" ? i18n("Demo monitor is running")
                        : i18n("Monitor is stopped")
                    wrapMode: Text.Wrap
                }

                Controls.Button {
                    visible: page.profileAvailable || Boolean(page.monitorMode)
                    enabled: !page.client?.busy
                    highlighted: !page.monitorMode
                    text: page.monitorMode === "live" ? i18n("Stop Live monitor")
                        : page.monitorMode === "demo" ? i18n("Stop Demo monitor")
                        : i18n("Start Live monitor")
                    onClicked: page.monitor(page.monitorMode ? null : "live")
                }
            }

            Controls.ToolButton {
                id: demoSettings
                checkable: true
                text: i18n("Demo settings")
                icon.name: checked ? "go-down" : "go-next"
                Accessible.description: checked ? i18n("Expanded") : i18n("Collapsed")
            }

            ColumnLayout {
                Layout.fillWidth: true
                visible: demoSettings.checked

                Controls.Label {
                    Layout.fillWidth: true
                    text: page.profileAvailable ? i18n("Try the widget with simulated usage and separate Demo accounts.")
                        : i18n("Try the widget with simulated usage. Create a local profile to edit Demo accounts.")
                    wrapMode: Text.Wrap
                }

                Controls.Button {
                    visible: page.monitorMode !== "demo"
                    enabled: !page.client?.busy
                    text: page.monitorMode === "live" ? i18n("Switch to Demo monitor") : i18n("Start Demo monitor")
                    onClicked: page.monitor("demo")
                }

                ConfigAccounts {
                    Layout.fillWidth: true
                    visible: page.profileAvailable
                    enabled: page.editable
                    settingsPage: page
                    demo: true
                }
            }

            Controls.ToolButton {
                id: monitorOptions
                visible: page.monitorMode !== "live"
                checkable: true
                text: i18n("Monitor options")
                icon.name: checked ? "go-down" : "go-next"
                Accessible.description: checked ? i18n("Expanded") : i18n("Collapsed")
            }

            Kirigami.FormLayout {
                Layout.fillWidth: true
                visible: monitorOptions.visible && monitorOptions.checked
                enabled: !page.client?.busy

                Controls.Button {
                    visible: page.monitorMode === "demo" && page.profileAvailable
                    text: i18n("Switch to Live monitor")
                    onClicked: page.monitor("live")
                }

                Controls.ComboBox {
                    Kirigami.FormData.label: i18n("Widget data source")
                    visible: !page.monitorMode
                    model: [i18n("Demo"), i18n("Live")]
                    currentIndex: page.cfg_demo ? 0 : 1
                    onActivated: index => { page.cfg_demo = index === 0 }
                }
            }
        }

        ConfigAlerts {
            Layout.fillWidth: true
            visible: page.ready && section.currentIndex === 1
            enabled: page.editable
            settingsPage: page
        }

        Kirigami.FormLayout {
            Layout.fillWidth: true
            visible: page.ready && section.currentIndex === 2
            enabled: page.editable

            Controls.ComboBox {
                readonly property var choices: ["system", "light", "dark"]
                Kirigami.FormData.label: i18n("Color scheme")
                model: [i18n("System"), i18n("Light"), i18n("Dark")]
                currentIndex: Math.max(0, choices.indexOf(page.config.appearance?.colorScheme))
                onActivated: index => page.client.apply({action: "appearance", value: {colorScheme: choices[index]}})
            }

            Controls.ComboBox {
                readonly property var choices: ["system", "12h", "24h"]
                Kirigami.FormData.label: i18n("Clock format")
                model: [i18n("System"), i18n("12-hour"), i18n("24-hour")]
                currentIndex: Math.max(0, choices.indexOf(page.config.appearance?.clockFormat))
                onActivated: index => page.client.apply({action: "appearance", value: {clockFormat: choices[index]}})
            }
        }
    }

    Controls.Dialog {
        id: confirmation
        title: i18n("Confirm change")
        modal: true
        width: Math.min(page.availableWidth, Kirigami.Units.gridUnit * 24)
        anchors.centerIn: Controls.Overlay.overlay
        standardButtons: Controls.Dialog.Ok | Controls.Dialog.Cancel
        onAccepted: {
            if (page.confirmedRequest && page.ready && !page.client.busy) {
                if (page.confirmedOperation) {
                    page.client.begin(page.confirmedRequest)
                } else {
                    page.importPending = page.confirmedRequest.action === "migrate"
                    page.client.apply(page.confirmedRequest)
                }
            }
            page.confirmedRequest = null
        }
        onRejected: page.confirmedRequest = null

        contentItem: Controls.Label {
            text: page.confirmationText
            wrapMode: Text.Wrap
            textFormat: Text.PlainText
        }
    }

    Controls.Dialog {
        id: renameDialog
        title: i18n("Rename account")
        modal: true
        anchors.centerIn: Controls.Overlay.overlay
        standardButtons: Controls.Dialog.Ok | Controls.Dialog.Cancel
        onOpened: labelInput.forceActiveFocus()
        onAccepted: {
            if (page.renameRequest && page.editable && labelInput.text.trim())
                page.client.apply(Object.assign({}, page.renameRequest, {label: labelInput.text.trim()}))
        }

        contentItem: Controls.TextField {
            id: labelInput
            maximumLength: 64
            Accessible.name: i18n("Account name")
            onAccepted: renameDialog.accept()
        }
    }

    Controls.Dialog {
        id: vaultDialog
        title: i18n("Choose vault")
        modal: true
        anchors.centerIn: Controls.Overlay.overlay
        standardButtons: Controls.Dialog.Ok | Controls.Dialog.Cancel
        onAccepted: {
            const request = page.vaultRequest
            page.vaultRequest = null
            if (request && page.editable && collectionPicker.currentIndex >= 0)
                page.client.begin(Object.assign({}, request, {collection: collectionPicker.currentText}))
        }
        onRejected: page.vaultRequest = null

        contentItem: ColumnLayout {
            Controls.Label {
                visible: !collectionPicker.count
                text: i18n("No vaults are available.")
            }
            Controls.ComboBox {
                id: collectionPicker
                visible: count > 0
                Accessible.name: i18n("Vault")
            }
        }
    }
}
