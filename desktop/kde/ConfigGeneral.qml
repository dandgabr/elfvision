import QtQuick
import QtQuick.Controls as Controls
import QtQuick.Layouts
import org.kde.kirigami as Kirigami
import org.kde.plasma.plasmoid
import "apiSetupHelp.mjs" as ApiHelp

ConfigPresentation {
    id: page

    objectName: "elfvisionAccountsSettings"
    useService: false
    editKeys: ["demo", "profile"]

    readonly property var op: client?.operation ?? ({})
    readonly property bool profileAvailable: Boolean(config.profile)
    readonly property string monitorMode: config.mode || ""
    readonly property bool accountOperationActive: ["pending", "input", "authorize"].includes(op.state)
    readonly property bool enteringOAuthClient: op.state === "input" && op.kind === "oauth-client"
    readonly property bool advancedOAuthClient: enteringOAuthClient && oauthClientId.text.trim().startsWith("{")
    property bool importPending
    property int importedAccounts: -1
    property var confirmedRequest
    property bool confirmedOperation
    property string confirmationText
    property var apiGuide
    property var pendingApiAccount
    property var renameRequest
    property bool editingGoogleProject
    property bool resumeGoogleAfterProject
    property string pendingGoogleProject
    property string googleLoginAfterClient
    property var vaultRequest
    property string observedMode
    property string seenVaultOperation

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
        editingGoogleProject = false
        renameRequest = capture({action: "rename", connector: connector.id, mode})
        labelInput.text = connector.label
        renameDialog.open()
    }

    function editProject(connector, resumeSetup = false) {
        editingGoogleProject = connector.providerId === "gemini-api"
        resumeGoogleAfterProject = resumeSetup
        renameRequest = capture({action: "project", connector: connector.id, mode: "live"})
        labelInput.text = connector.projectId ?? ""
        renameDialog.open()
    }

    function addGoogleAccount() {
        editingGoogleProject = true
        renameRequest = capture({action: "add", provider: "gemini-api", mode: "live"})
        labelInput.text = ""
        renameDialog.open()
    }

    function showApiGuide(provider, stage, request, resumeSetup = false) {
        apiGuide = {provider, stage, request: capture(request), resumeSetup}
        apiGuideDialog.open()
    }

    function finishApiGuide() {
        const guide = apiGuide
        apiGuide = null
        if (!guide || !editable)
            return
        const request = guide.request
        if (request.action === "add") {
            pendingApiAccount = {provider: guide.provider, ids: Array.from(config.connectors ?? [], row => row.id)}
            client.apply(request)
        } else {
            if (guide.resumeSetup)
                googleLoginAfterClient = request.connector
            client.begin(request)
        }
    }

    function advanceApiAccount() {
        if (!pendingApiAccount || !visible || client.busy)
            return
        const pending = pendingApiAccount
        pendingApiAccount = null
        if (!editable || client.error)
            return
        const added = Array.from(config.connectors ?? []).filter(row =>
            row.providerId === pending.provider && !pending.ids.includes(row.id))
        if (added.length === 1)
            client.begin({action: "key", connector: added[0].id})
    }

    function continueGoogleSetup(account) {
        if (account.geminiSetup === "project")
            editProject(account, true)
        else if (account.geminiSetup === "client")
            showApiGuide("gemini-api", "oauth", {action: "oauth-client", connector: account.id}, true)
        else if (account.geminiSetup === "login")
            showApiGuide("gemini-api", "signin", {action: "connect", connector: account.id})
    }

    function advanceGoogleSetup() {
        if (!visible || client.busy)
            return
        const rows = Array.from(config.connectors ?? [])
        if (pendingGoogleProject) {
            if (!editable || client.error) {
                pendingGoogleProject = ""
                return
            }
            const account = rows.find(row => row.providerId === "gemini-api" && row.projectId === pendingGoogleProject)
            if (account) {
                pendingGoogleProject = ""
                continueGoogleSetup(account)
            }
        } else if (googleLoginAfterClient) {
            if (!editable || client.error || ["failed", "cancelled"].includes(op.state)) {
                googleLoginAfterClient = ""
                return
            }
            const account = rows.find(row => row.id === googleLoginAfterClient)
            if (account?.geminiSetup === "login" && op.state === "succeeded" && op.result?.result === "oauth-client") {
                googleLoginAfterClient = ""
                continueGoogleSetup(account)
            }
        }
    }

    function vaults(request) {
        vaultRequest = capture(request)
        client.begin({action: "vaults"})
    }

    function clearInput() {
        secretInput.clear()
        oauthClientId.clear()
        oauthClientSecret.clear()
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
        case "oauth_client_not_found": return i18n("No matching OAuth client was found in the installed tool. Enter the client details manually or use the tool’s existing sign-in.")
        case "oauth_client_import_failed": return i18n("Could not import the OAuth client from the local tool. Enter the client details manually or use the tool’s existing sign-in.")
        case "oauth_config_unsafe": return i18n("The OAuth client configuration file could not be read securely.")
        case "credential_missing": return i18n("The selected vault has no saved Elfvision credential for this account. Try another vault or reconnect the account.")
        case "locked": return i18n("Unlock the selected vault and try again.")
        case "ambiguous": return i18n("Several saved entries match this account. Select the vault that contains the correct Elfvision entry.")
        case "unavailable": return i18n("The credential vault is unavailable. Open your password manager and try again.")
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
            clearInput()
            confirmation.close()
            renameDialog.close()
            vaultDialog.close()
            apiGuideDialog.close()
            renameRequest = null
            apiGuide = null
            pendingApiAccount = null
            confirmedRequest = null
            vaultRequest = null
            pendingGoogleProject = ""
            googleLoginAfterClient = ""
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
            page.apiGuide = null
            page.pendingApiAccount = null
            page.vaultRequest = null
            page.pendingGoogleProject = ""
            page.googleLoginAfterClient = ""
            page.importPending = false
            page.importedAccounts = -1
            confirmation.close()
            renameDialog.close()
            vaultDialog.close()
            apiGuideDialog.close()
        }

        function onChanged() {
            const config = page.config
            if (page.pendingApiAccount)
                Qt.callLater(page.advanceApiAccount)
            if (page.pendingGoogleProject || page.googleLoginAfterClient)
                Qt.callLater(page.advanceGoogleSetup)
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
                page.clearInput()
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
                    : page.enteringOAuthClient ? (page.googleLoginAfterClient.length
                        ? i18n("Create a Desktop app OAuth client in Google Cloud. Paste the downloaded JSON in the OAuth client ID field.")
                        : i18n("Enter the OAuth application details for this provider. For advanced settings, paste OAuth client JSON into the ID field."))
                    : page.op.state === "input" ? i18n("Enter the requested credential.")
                    : i18n("Working…")
                wrapMode: Text.Wrap
            }

            Controls.Button {
                visible: page.op.state === "authorize"
                text: i18n("Open sign-in page")
                onClicked: page.client.authorize()
            }
            Controls.TextField {
                id: oauthClientId
                objectName: "elfvisionOAuthClientId"
                Layout.fillWidth: true
                visible: page.enteringOAuthClient
                Kirigami.FormData.label: i18n("OAuth client ID")
                Accessible.name: i18n("OAuth client ID")
                maximumLength: 8192
                echoMode: page.advancedOAuthClient ? TextInput.Password : TextInput.Normal
                inputMethodHints: Qt.ImhSensitiveData | Qt.ImhNoPredictiveText
                onAccepted: if (submitButton.enabled) submitButton.clicked()
            }

            Controls.TextField {
                id: oauthClientSecret
                objectName: "elfvisionOAuthClientSecret"
                Layout.fillWidth: true
                visible: page.enteringOAuthClient && !page.advancedOAuthClient
                Kirigami.FormData.label: i18n("OAuth client secret")
                Accessible.name: i18n("OAuth client secret")
                placeholderText: i18n("If required by the provider")
                echoMode: TextInput.Password
                inputMethodHints: Qt.ImhHiddenText | Qt.ImhSensitiveData | Qt.ImhNoPredictiveText
                maximumLength: 300
                onAccepted: if (submitButton.enabled) submitButton.clicked()
            }

            Controls.TextField {
                id: secretInput
                objectName: "elfvisionCredentialInput"
                Layout.fillWidth: true
                visible: !page.enteringOAuthClient && (page.op.state === "input" || page.op.state === "authorize")
                Kirigami.FormData.label: page.op.kind === "key" ? i18n("API key")
                    : i18n("Authorization response")
                echoMode: TextInput.Password
                inputMethodHints: Qt.ImhHiddenText | Qt.ImhSensitiveData | Qt.ImhNoPredictiveText
                maximumLength: 8192
                onAccepted: submitButton.clicked()
            }

            RowLayout {
                Controls.Button {
                    id: submitButton
                    objectName: "elfvisionSubmitCredential"
                    visible: secretInput.visible || page.enteringOAuthClient
                    enabled: page.enteringOAuthClient ? oauthClientId.length > 0 : secretInput.length > 0
                    text: i18n("Submit")
                    onClicked: {
                        if (page.advancedOAuthClient) {
                            page.client.submit(oauthClientId.text)
                        } else if (page.enteringOAuthClient) {
                            const details = {clientId: oauthClientId.text.trim(),
                                clientSecret: oauthClientSecret.text.trim() || null}
                            page.client.submit(JSON.stringify(details))
                        } else {
                            page.client.submit(secretInput.text)
                        }
                        page.clearInput()
                    }
                }
                Controls.Button {
                    text: i18n("Cancel operation")
                    onClicked: {
                        page.clearInput()
                        page.client.cancel()
                    }
                }
            }
        }

        Kirigami.InlineMessage {
            Layout.fillWidth: true
            visible: page.op.state === "succeeded"
                && ["oauth-client", "oauth-client-import", "oauth-client-existing", "oauth-client-public"].includes(page.op.result?.result)
            type: Kirigami.MessageType.Positive
            text: page.op.result?.result === "oauth-client-existing"
                ? i18n("The tool did not supply a new OAuth client. The saved Elfvision client is available for browser sign-in.")
                : page.op.result?.result === "oauth-client-public"
                ? i18n("OAuth client saved from the official Codex source code. Connect the account in your browser to sign in.")
                : i18n("OAuth client saved. Connect the account in your browser to sign in.")
        }

        Controls.Label {
            Layout.fillWidth: true
            visible: page.op.state === "succeeded" && page.vaultRequest && !page.vaultRequest.action
                && page.op.result?.result === "vaults"
            text: visible ? i18n("Available vaults: %1", (page.op.result.collections ?? []).join(", ") || i18n("None")) : ""
            wrapMode: Text.Wrap
            textFormat: Text.PlainText
        }

        ColumnLayout {
            Layout.fillWidth: true
            visible: page.ready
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
                    text: i18n("Create a local profile to connect Live accounts, or import your settings from GNOME. Profile changes take effect immediately.")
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

            Controls.Label {
                Layout.fillWidth: true
                text: i18n("Monitor and account actions take effect immediately.")
                wrapMode: Text.Wrap
            }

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

            Controls.CheckBox {
                visible: page.profileAvailable && typeof page.config.autoStartLive === "boolean"
                enabled: !page.client?.busy
                checked: page.config.autoStartLive === true
                text: i18n("Start Live monitoring at login")
                nextCheckState: function() {
                    page.client.apply({action: "auto-start-live", value: !checked})
                    return checkState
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
        id: apiGuideDialog
        objectName: "elfvisionApiGuideDialog"
        title: page.apiGuide?.stage === "oauth" ? i18n("Set up Google OAuth")
            : page.apiGuide?.stage === "signin" ? i18n("Before signing in to Google")
            : i18n("Get an API key for %1", page.config.providers?.find(
                provider => provider.id === page.apiGuide?.provider)?.name ?? "")
        modal: true
        anchors.centerIn: Controls.Overlay.overlay
        width: Math.min(Kirigami.Units.gridUnit * 29, page.width - Kirigami.Units.largeSpacing * 2)
        standardButtons: Controls.Dialog.Ok | Controls.Dialog.Cancel
        onOpened: standardButton(Controls.Dialog.Ok).text = i18n("Continue")
        onAccepted: page.finishApiGuide()
        onRejected: page.apiGuide = null

        contentItem: Controls.ScrollView {
            contentWidth: availableWidth
            implicitHeight: Math.min(apiGuideSteps.implicitHeight, page.height * 0.62)
            Controls.ScrollBar.horizontal.policy: Controls.ScrollBar.AlwaysOff

            ApiSetupHelp {
                id: apiGuideSteps
                width: parent ? parent.width : 0
                steps: page.apiGuide
                    ? ApiHelp.apiSetupSteps(page.apiGuide.provider, page.apiGuide.stage, text => i18n(text))
                    : []
            }
        }
    }

    Controls.Dialog {
        id: renameDialog
        readonly property bool validInput: {
            const value = labelInput.text.trim()
            if (page.editingGoogleProject)
                return /^[1-9][0-9]{4,19}$/.test(value) ||
                    (!value && page.renameRequest?.action === "project" && !page.resumeGoogleAfterProject)
            return page.renameRequest?.action === "project" || Boolean(value)
        }
        title: ["add", "project"].includes(page.renameRequest?.action) ? (page.editingGoogleProject
            ? i18n("Google Cloud project number") : i18n("OpenAI project ID")) : i18n("Rename account")
        modal: true
        anchors.centerIn: Controls.Overlay.overlay
        width: Math.min(Kirigami.Units.gridUnit * 26, page.width - Kirigami.Units.largeSpacing * 2)
        standardButtons: Controls.Dialog.Ok | Controls.Dialog.Cancel
        onOpened: {
            standardButton(Controls.Dialog.Ok).enabled = validInput
            labelInput.forceActiveFocus()
        }
        onValidInputChanged: {
            if (visible)
                standardButton(Controls.Dialog.Ok).enabled = validInput
        }
        onAccepted: {
            if (page.renameRequest && page.editable) {
                const value = labelInput.text.trim()
                if (page.renameRequest.action === "add" && value) {
                    page.pendingGoogleProject = value
                    page.client.apply(Object.assign({}, page.renameRequest, {value}))
                } else if (page.renameRequest.action === "project") {
                    if (page.resumeGoogleAfterProject && value)
                        page.pendingGoogleProject = value
                    page.client.apply(Object.assign({}, page.renameRequest, {value}))
                } else if (value)
                    page.client.apply(Object.assign({}, page.renameRequest, {label: value}))
            }
        }

        contentItem: ColumnLayout {
            spacing: Kirigami.Units.smallSpacing

            ApiSetupHelp {
                Layout.fillWidth: true
                visible: steps.length > 0
                steps: ["add", "project"].includes(page.renameRequest?.action)
                    ? ApiHelp.apiSetupSteps(page.editingGoogleProject ? "gemini-api" : "openai-api",
                        "project", text => i18n(text))
                    : []
            }

            Controls.TextField {
                id: labelInput
                objectName: "elfvisionAccountValue"
                Layout.fillWidth: true
                maximumLength: page.editingGoogleProject ? 20 : page.renameRequest?.action === "project" ? 105 : 64
                Accessible.name: page.renameRequest?.action === "rename" ? i18n("Account name") : renameDialog.title
                placeholderText: page.editingGoogleProject ? "123456789012" : page.renameRequest?.action === "project" ? "proj_…" : ""
                onAccepted: if (renameDialog.validInput) renameDialog.accept()
            }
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
            implicitWidth: Kirigami.Units.gridUnit * 22
            Controls.Label {
                Layout.fillWidth: true
                visible: page.vaultRequest?.action === "bind"
                text: i18n("Choose the vault containing the credential Elfvision previously saved for this account. To use the local tool’s sign-in, choose the read-only option in the account menu.")
                wrapMode: Text.Wrap
            }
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
