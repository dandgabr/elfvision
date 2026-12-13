import QtQuick
import QtQuick.Controls as Controls
import QtQuick.Layouts
import org.kde.kirigami as Kirigami

ColumnLayout {
    id: accounts

    required property var settingsPage
    required property bool demo
    readonly property var config: settingsPage.config
    readonly property var client: settingsPage.client
    readonly property string mode: demo ? "demo" : "live"
    readonly property var providers: config.providers ?? []
    readonly property var connectors: orderedConnectors()

    function orderedConnectors() {
        const rows = Array.from(accounts.demo ? (config.demo?.connectors ?? []) : (config.connectors ?? []))
        const order = accounts.demo ? (config.demo?.order ?? []) : []
        if (!order.length)
            return rows
        const ranks = new Map(Array.from(order, (id, index) => [id, index]))
        return rows.sort((a, b) => (ranks.get(a.id) ?? rows.length) - (ranks.get(b.id) ?? rows.length))
    }

    function reorder(from, offset) {
        const order = connectors.map(row => row.id)
        const [id] = order.splice(from, 1)
        order.splice(from + offset, 0, id)
        client.apply({action: "reorder", mode, order})
    }

    function connectAccount(connector, provider) {
        const request = {action: provider.auth === "api-key" ? "key" : "connect", connector: connector.id}
        if (["openai-api", "anthropic-api"].includes(provider.id)) {
            settingsPage.showApiGuide(provider.id, "key", request)
            return
        }
        if (provider.id === "gemini-api") {
            settingsPage.showApiGuide(provider.id, "signin", request)
            return
        }
        if (provider.terms) {
            settingsPage.confirm(i18n("Using %1 through Elfvision may be restricted by the provider’s terms. Confirm that you understand the provider’s terms and want to continue.", provider.name),
                Object.assign({}, request, {acceptTerms: true}))
        } else {
            client.begin(request)
        }
    }

    function harness(connector, provider) {
        const request = {action: "harness", connector: connector.id}
        if (connector.credentialMode === "harness") {
            client.begin(Object.assign({}, request, {value: "extension"}))
        } else {
            settingsPage.confirm(
                provider.terms
                    ? i18n("Use the read-only credential from %1? Confirm that you understand the provider’s terms and want to continue.", provider.name)
                    : i18n("Use the read-only credential from %1?", provider.name),
                Object.assign({}, request, {value: "harness", confirm: true, acceptTerms: Boolean(provider.terms)}))
        }
    }

    function credentialStatus(connector) {
        switch (connector.credentialState) {
        case "borrowed": return i18n("Read-only tool credential selected")
        case "bound": return i18n("Vault credential linked")
        case "transfer_pending": return i18n("Vault transfer pending")
        default: return i18n("Credential needed")
        }
    }

    RowLayout {
        Layout.fillWidth: true

        Controls.ComboBox {
            id: providerPicker
            Layout.fillWidth: true
            model: accounts.providers
            textRole: "name"
            valueRole: "id"
            Accessible.name: accounts.demo ? i18n("Demo provider") : i18n("Provider")
        }

        Controls.Button {
            text: accounts.demo ? i18n("Add Demo account") : i18n("Add account")
            enabled: providerPicker.currentIndex >= 0
            onClicked: {
                if (!accounts.demo && providerPicker.currentValue === "gemini-api")
                    accounts.settingsPage.addGoogleAccount()
                else if (!accounts.demo && ["openai-api", "anthropic-api"].includes(providerPicker.currentValue))
                    accounts.settingsPage.showApiGuide(providerPicker.currentValue, "key",
                        {action: "add", provider: providerPicker.currentValue, mode: "live"})
                else
                    accounts.client.apply({action: "add", provider: providerPicker.currentValue, mode: accounts.mode})
            }
        }
    }

    Kirigami.FormLayout {
        Layout.fillWidth: true
        visible: accounts.demo

        Controls.ComboBox {
            readonly property var choices: ["steady", "flaky", "drift"]
            Kirigami.FormData.label: i18n("Demo scenario")
            model: [i18n("Steady"), i18n("Intermittent errors"), i18n("Changing usage")]
            currentIndex: Math.max(0, choices.indexOf(accounts.config.demo?.scenario))
            onActivated: index => accounts.client.apply({action: "demo", mode: "demo", value: {scenario: choices[index]}})
        }
    }

    Controls.Label {
        visible: !accounts.connectors.length
        Layout.fillWidth: true
        text: accounts.demo ? i18n("No Demo accounts. Add a provider and enable its simulated data.")
            : i18n("No Live accounts. Add a provider to connect an account.")
        wrapMode: Text.Wrap
    }

    Repeater {
        model: accounts.connectors

        delegate: RowLayout {
            id: row
            required property var modelData
            required property int index
            readonly property var provider: accounts.providers.find(item => item.id === modelData.providerId) ?? ({})
            readonly property bool paused: accounts.demo ? !(accounts.config.demo?.connected ?? []).includes(modelData.id)
                : Boolean(modelData.paused)
            readonly property bool borrowed: modelData.credentialMode === "harness"
            readonly property bool bound: modelData.credentialState === "bound"
            readonly property var transfer: modelData.transfer
            readonly property bool canBorrow: ["command-code", "codex", "claude", "antigravity"].includes(modelData.providerId)
            readonly property bool apiKey: provider.auth === "api-key"
            readonly property bool canConnect: !accounts.demo && !borrowed && !transfer
            readonly property bool requiresGoogleSetup: row.modelData.providerId === "gemini-api"
                && Boolean(row.modelData.geminiSetup) && row.modelData.geminiSetup !== "ready"

            Layout.fillWidth: true

            ColumnLayout {
                Layout.fillWidth: true
                spacing: 0

                Controls.Label {
                    Layout.fillWidth: true
                    text: row.modelData.label
                    textFormat: Text.PlainText
                    elide: Text.ElideRight
                }

                Controls.Label {
                    Layout.fillWidth: true
                    text: !accounts.demo && row.requiresGoogleSetup ? ({
                        project: i18n("Step 1 of 3 · Enter the Google Cloud project number"),
                        client: i18n("Step 2 of 3 · Create a Desktop app OAuth client in Google Cloud and paste its JSON"),
                        login: i18n("Step 3 of 3 · Sign in to Google")
                    })[row.modelData.geminiSetup] : accounts.demo ? (row.paused ? i18n("Disabled") : i18n("Enabled"))
                        : row.paused ? i18n("Paused · %1", accounts.credentialStatus(row.modelData))
                            : accounts.credentialStatus(row.modelData)
                    textFormat: Text.PlainText
                    wrapMode: Text.Wrap
                }

                Controls.Label {
                    Layout.fillWidth: true
                    visible: Boolean(row.transfer)
                    text: row.transfer?.published
                        ? i18n("Moved from %1 to %2", row.transfer.source, row.transfer.target)
                        : i18n("Moving from %1 to %2", row.transfer?.source ?? "", row.transfer?.target ?? "")
                    textFormat: Text.PlainText
                    wrapMode: Text.Wrap
                }
            }

            Controls.Button {
                visible: row.canConnect
                text: row.requiresGoogleSetup ? i18n("Continue setup") : row.apiKey ? (row.bound ? i18n("Replace API key") : i18n("Set API key"))
                    : row.bound ? i18n("Relink vault credential") : i18n("Connect")
                onClicked: {
                    if (row.requiresGoogleSetup)
                        accounts.settingsPage.continueGoogleSetup(row.modelData)
                    else if (row.bound && !row.apiKey)
                        accounts.settingsPage.vaults({action: "bind", connector: row.modelData.id})
                    else
                        accounts.connectAccount(row.modelData, row.provider)
                }
            }

            Controls.ToolButton {
                icon.name: "overflow-menu"
                Accessible.name: i18n("Account actions")
                onClicked: actions.open()

                Controls.Menu {
                    id: actions
                    y: parent.height

                    Controls.MenuItem {
                        text: i18n("Rename")
                        onTriggered: accounts.settingsPage.rename(row.modelData, accounts.mode)
                    }
                    Controls.MenuItem {
                        visible: !accounts.demo && ["openai-api", "gemini-api"].includes(row.modelData.providerId)
                        text: row.modelData.providerId === "gemini-api" ? i18n("Google Cloud project number") : i18n("OpenAI project ID")
                        onTriggered: accounts.settingsPage.editProject(row.modelData)
                    }
                    Controls.MenuItem {
                        text: accounts.demo ? (row.paused ? i18n("Enable") : i18n("Disable"))
                            : (row.paused ? i18n("Resume") : i18n("Pause"))
                        onTriggered: accounts.client.apply({action: row.paused ? "resume" : "pause",
                            connector: row.modelData.id, mode: accounts.mode})
                    }
                    Controls.MenuItem {
                        text: i18n("Move account up")
                        enabled: row.index > 0
                        onTriggered: accounts.reorder(row.index, -1)
                    }
                    Controls.MenuItem {
                        text: i18n("Move account down")
                        enabled: row.index + 1 < accounts.connectors.length
                        onTriggered: accounts.reorder(row.index, 1)
                    }
                    Controls.MenuSeparator {
                        visible: !accounts.demo
                    }
                    Controls.MenuItem {
                        visible: row.canConnect && row.bound && !row.apiKey
                        text: i18n("Reconnect in browser")
                        onTriggered: accounts.connectAccount(row.modelData, row.provider)
                    }
                    Controls.MenuItem {
                        visible: !accounts.demo && !row.borrowed && row.provider.auth === "oauth-pkce"
                        text: i18n("Enter OAuth client details…")
                        onTriggered: {
                            const request = {action: "oauth-client", connector: row.modelData.id}
                            if (row.provider.id === "gemini-api")
                                accounts.settingsPage.showApiGuide(row.provider.id, "oauth", request)
                            else
                                accounts.client.begin(request)
                        }
                    }
                    Controls.MenuItem {
                        visible: !accounts.demo && !row.borrowed && row.canBorrow && row.provider.auth === "oauth-pkce"
                        text: i18n("Import OAuth client from local tool…")
                        onTriggered: accounts.settingsPage.confirm(
                            i18n("Import the OAuth client ID and any available client secret from the installed %1 tool? This replaces the client settings for this provider. Existing Elfvision accounts from this provider may need to sign in again.", row.provider.name)
                            + (row.provider.id === "codex" ? "\n\n" + i18n("If no local or saved client is available, Elfvision can use the client ID from the official Codex source code.") : ""),
                            {action: "oauth-client-import", connector: row.modelData.id})
                    }
                    Controls.MenuItem {
                        visible: !accounts.demo && row.canBorrow && !row.transfer
                        text: row.borrowed ? i18n("Use Elfvision credential") : i18n("Use read-only tool credential")
                        onTriggered: accounts.harness(row.modelData, row.provider)
                    }
                    Controls.MenuItem {
                        visible: row.canConnect && (!row.bound || row.apiKey)
                        text: row.bound ? i18n("Relink vault credential") : i18n("Link existing vault credential")
                        onTriggered: accounts.settingsPage.vaults({action: "bind", connector: row.modelData.id})
                    }
                    Controls.MenuItem {
                        visible: !accounts.demo && !row.borrowed && (!row.transfer || !row.transfer.published)
                            && row.modelData.credentialState !== "credential_unbound"
                        text: row.transfer ? i18n("Retry vault transfer") : i18n("Move to another vault")
                        onTriggered: {
                            const request = {action: "move", connector: row.modelData.id}
                            if (row.transfer?.target)
                                accounts.client.begin(Object.assign({}, request, {collection: row.transfer.target}))
                            else
                                accounts.settingsPage.vaults(request)
                        }
                    }
                    Controls.MenuItem {
                        visible: Boolean(row.transfer && !row.transfer.published) && !accounts.demo
                        text: i18n("Cancel vault transfer")
                        onTriggered: accounts.settingsPage.confirm(i18n("Cancel the pending transfer and discard its destination copy?"),
                            {action: "cancel-move", connector: row.modelData.id, confirm: true})
                    }
                    Controls.MenuItem {
                        visible: Boolean(row.transfer?.published) && !accounts.demo
                        text: i18n("Delete original credential")
                        onTriggered: accounts.settingsPage.confirm(i18n("Delete the original credential after the service checks the destination copy?"),
                            {action: "remove-origin", connector: row.modelData.id, confirm: true})
                    }
                    Controls.MenuItem {
                        visible: Boolean(row.transfer?.published) && !accounts.demo
                        text: i18n("Keep original credential")
                        onTriggered: accounts.settingsPage.confirm(i18n("Keep the original credential and clear the record of this transfer?"),
                            {action: "forget-origin", connector: row.modelData.id, confirm: true})
                    }
                    Controls.MenuSeparator {}
                    Controls.MenuItem {
                        text: i18n("Remove account")
                        enabled: !row.transfer
                        onTriggered: accounts.settingsPage.confirm(accounts.demo
                            ? i18n("Remove the Demo account “%1”?", row.modelData.label)
                            : i18n("Remove “%1” and delete its Elfvision-managed credential?", row.modelData.label),
                            {action: "remove", connector: row.modelData.id, mode: accounts.mode, confirm: true})
                    }
                }
            }
        }
    }

    Controls.ToolButton {
        id: advancedAccounts
        visible: !accounts.demo || Boolean(accounts.connectors.length)
        checkable: true
        text: accounts.demo ? i18n("Demo account tools") : i18n("Account and vault tools")
        icon.name: checked ? "go-down" : "go-next"
        Accessible.description: checked ? i18n("Expanded") : i18n("Collapsed")
    }

    Flow {
        Layout.fillWidth: true
        visible: advancedAccounts.visible && advancedAccounts.checked
        spacing: Kirigami.Units.smallSpacing

        Controls.Button {
            text: i18n("List vaults")
            visible: !accounts.demo
            onClicked: accounts.settingsPage.vaults({})
        }
        Controls.Button {
            text: i18n("Recover accounts")
            visible: !accounts.demo
            onClicked: accounts.settingsPage.confirm(i18n("Restore missing accounts from saved Elfvision records? After restoring an account, use Link existing vault credential to reconnect it."),
                {action: "recover", confirm: true})
        }
        Controls.Button {
            text: i18n("Remove all accounts")
            visible: Boolean(accounts.connectors.length)
            onClicked: accounts.settingsPage.confirm(accounts.demo ? i18n("Remove all Demo accounts?")
                : i18n("Remove all Live accounts and delete their Elfvision-managed credentials?"),
                {action: "remove-all", mode: accounts.mode, confirm: true})
        }
    }
}
