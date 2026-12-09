import QtQuick
import QtQuick.Controls as Controls
import QtQuick.Layouts
import org.kde.kirigami as Kirigami
import "themePresentation.mjs" as Appearance

ColumnLayout {
    id: root

    property var catalog
    property string selectedId: "system-plasma"
    signal themeSelected(string id)

    readonly property var entries: catalog?.entries ?? []
    readonly property var families: catalog?.fontFamilies ?? []
    readonly property var choices: [{id: "system-plasma", name: i18n("System (Plasma)")}].concat(Array.from(entries))
    readonly property var selectedTheme: choices.find(entry => entry.id === selectedId)
    readonly property var roles: [
        {id: "body", title: i18n("Body")},
        {id: "display", title: i18n("Display")},
        {id: "mono", title: i18n("Monospace")},
    ]
    readonly property var suggestedFiles: {
        const missing = roles.map(role => selectedTheme?.fonts?.[role.id]?.name).filter(name => name
            && !Array.from(families).some(family => family.toLowerCase() === name.toLowerCase()));
        return Array.from(catalog?.suggested ?? []).filter(entry => missing.includes(entry.family));
    }

    function materialTitle(id) {
        switch (id) {
        case "translucent": return i18n("Translucent")
        case "decorative-glass": return i18n("Decorative glass")
        case "frosted-glass": return i18n("Frosted glass")
        default: return i18n("Opaque")
        }
    }

    function rejectionMessage(problem) {
        switch (problem) {
        case "invalid-id": return i18n("Invalid theme ID")
        case "unsafe-path": return i18n("Only regular files and folders inside the themes folder are accepted")
        case "size-limit": return i18n("Theme file exceeds 64 KiB")
        case "invalid-json": return i18n("Invalid JSON")
        case "invalid-tokens": return i18n("Missing or invalid light or dark palette")
        case "id-mismatch": return i18n("Theme ID differs from the folder name")
        case "invalid-effects": return i18n("Invalid material or effects profile")
        case "invalid-fonts": return i18n("Invalid font family declaration")
        case "entry-limit": return i18n("The themes folder contains too many entries")
        default: return i18n("Theme file could not be read")
        }
    }

    function installationStatus(status) {
        switch (status) {
        case "catalog-failed": return i18n("The theme catalog could not be loaded.")
        case "installing": return i18n("Downloading and verifying font files…")
        case "installed": return i18n("Fonts installed. Reopen your session if Plasma still uses a substitute.")
        case "download-failed": return i18n("Fonts could not be downloaded. Check your connection and try again.")
        case "install-failed":
        case "invalid-selection": return i18n("Font installation failed. Your current fonts remain available.")
        default: return ""
        }
    }

    Component.onCompleted: catalog?.refresh()

    Controls.ComboBox {
        id: selection
        Layout.fillWidth: true
        model: root.choices
        textRole: "name"
        valueRole: "id"
        currentIndex: Math.max(0, indexOfValue(root.selectedId))
        Accessible.name: i18n("Theme")
        onActivated: root.themeSelected(currentValue)
    }

    Controls.Label {
        Layout.fillWidth: true
        visible: !root.selectedTheme && root.entries.length > 0
        text: i18n("The selected theme is unavailable. Plasma’s system theme is in use.")
        wrapMode: Text.Wrap
    }

    Controls.Label {
        Layout.fillWidth: true
        visible: root.selectedTheme?.origin === "local"
        text: i18n("Local theme")
        wrapMode: Text.Wrap
    }

    RowLayout {
        Layout.fillWidth: true

        Repeater {
            model: [{id: "light", name: i18n("Light")}, {id: "dark", name: i18n("Dark")}]
            delegate: Rectangle {
                id: sample
                required property var modelData
                readonly property var tokens: Appearance.theme(root.entries, root.selectedId, modelData.id, {
                    accent: Kirigami.Theme.highlightColor,
                }, root.families)
                Layout.fillWidth: true
                Layout.preferredWidth: 1
                implicitHeight: caption.implicitHeight + Kirigami.Units.largeSpacing
                color: tokens.bg
                radius: tokens.controlRadius
                border.color: tokens.border
                border.width: tokens.borderWidth
                RowLayout {
                    anchors.fill: parent
                    anchors.leftMargin: Kirigami.Units.smallSpacing
                    anchors.rightMargin: Kirigami.Units.smallSpacing
                    Rectangle {
                        implicitWidth: Kirigami.Units.smallSpacing
                        implicitHeight: implicitWidth
                        radius: implicitWidth / 2
                        color: sample.tokens.focus
                    }
                    Controls.Label {
                        id: caption
                        Layout.fillWidth: true
                        text: sample.modelData.name
                        color: sample.tokens.fg
                        font.family: sample.tokens.displayFamily || Kirigami.Theme.defaultFont.family
                        wrapMode: Text.Wrap
                    }
                }
            }
        }
    }

    Controls.Label {
        Layout.fillWidth: true
        text: i18n("Compatible materials: %1", Array.from(root.selectedTheme?.effects?.compatibleMaterials
            ?? ["opaque", "translucent", "decorative-glass", "frosted-glass"]).map(id => root.materialTitle(id)).join(i18nc("List separator", ", ")))
        wrapMode: Text.Wrap
    }

    Flow {
        Layout.fillWidth: true
        spacing: Kirigami.Units.smallSpacing
        Controls.Button {
            text: i18n("Open themes folder")
            enabled: Boolean(root.catalog)
            onClicked: folderError.visible = !root.catalog.openFolder()
        }
        Controls.Button {
            text: i18n("Reload themes")
            enabled: Boolean(root.catalog) && !root.catalog.installing
            onClicked: root.catalog.refresh()
        }
    }

    Controls.Label {
        id: folderError
        Layout.fillWidth: true
        visible: false
        text: i18n("The themes folder could not be opened.")
        wrapMode: Text.Wrap
    }

    Repeater {
        model: root.catalog?.rejected ?? []
        delegate: Controls.Label {
            required property var modelData
            Layout.fillWidth: true
            text: modelData.id ? i18n("%1: %2", modelData.id, root.rejectionMessage(modelData.problem)) : root.rejectionMessage(modelData.problem)
            textFormat: Text.PlainText
            wrapMode: Text.WrapAnywhere
        }
    }

    Repeater {
        model: root.roles
        delegate: Controls.Label {
            required property var modelData
            readonly property var stack: root.selectedTheme?.fonts?.[modelData.id]
            readonly property string family: Appearance.resolveFont(stack, root.families)
            Layout.fillWidth: true
            visible: Boolean(stack?.name)
            text: stack?.name?.toLowerCase() === family.toLowerCase()
                ? i18n("%1 font: %2 (installed)", modelData.title, family)
                : i18n("%1 font: %2 → %3", modelData.title, stack?.name ?? "", family)
            textFormat: Text.PlainText
            wrapMode: Text.Wrap
        }
    }

    Controls.Button {
        visible: root.suggestedFiles.length > 0
        enabled: !root.catalog?.installing
        text: i18n("Install suggested fonts…")
        onClicked: {
            confirm.files = root.suggestedFiles.slice()
            confirm.open()
        }
    }

    Controls.Label {
        Layout.fillWidth: true
        visible: text.length > 0
        text: root.installationStatus(root.catalog?.status ?? "")
        wrapMode: Text.Wrap
    }

    Controls.Dialog {
        id: confirm
        property var files: []
        parent: Controls.Overlay.overlay
        anchors.centerIn: parent
        width: Math.min(parent ? parent.width - 2 * Kirigami.Units.largeSpacing : Kirigami.Units.gridUnit * 20,
            Kirigami.Units.gridUnit * 20)
        modal: true
        title: i18n("Install suggested fonts?")
        standardButtons: Controls.Dialog.Ok | Controls.Dialog.Cancel
        onAccepted: root.catalog?.installFonts(files.map(file => file.id))
        contentItem: Item {
            implicitHeight: prompt.implicitHeight

            Controls.Label {
                id: prompt
                width: Math.max(0, confirm.width - confirm.leftPadding - confirm.rightPadding)
                text: i18n("Download %1 from GitHub and install the OFL-licensed fonts for your user account?",
                    [...new Set(confirm.files.map(file => file.family))].join(i18nc("List separator", ", ")))
                textFormat: Text.PlainText
                wrapMode: Text.Wrap
            }
        }
    }
}
