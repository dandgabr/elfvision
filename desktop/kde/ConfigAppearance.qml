import QtQuick
import QtQuick.Controls as Controls
import QtQuick.Layouts
import org.kde.kirigami as Kirigami
import org.kde.plasma.plasmoid
import "themePresentation.mjs" as Appearance

ConfigPresentation {
    id: page
    objectName: "elfvisionAppearanceSettings"

    property string previewScheme: "system"

    readonly property var themeCatalog: Plasmoid.themeCatalog
    readonly property string colorScheme: config.appearance?.colorScheme ?? "system"
    readonly property var previewTheme: Appearance.theme(themeCatalog?.entries ?? [], cfg_themeId, previewScheme === "system" ? colorScheme : previewScheme, {
        bg: Kirigami.Theme.backgroundColor,
        surface: Kirigami.Theme.alternateBackgroundColor,
        fg: Kirigami.Theme.textColor,
        accent: Kirigami.Theme.highlightColor
    }, themeCatalog?.fontFamilies ?? [])
    readonly property string popupMaterial: Appearance.appliedMaterial(previewTheme, cfg_material,
        cfg_transparency, themeCatalog?.frostedSupported ?? false)
    readonly property bool illustrateFrost: (cfg_material === "system" ? previewTheme.preferredMaterial : cfg_material)
        === "frosted-glass"
    readonly property bool frostPreview: surface.appliedMaterial === "frosted-glass"

    editKeys: ["themeId", "effects", "transparency", "material"]

    function updateShared(value) {
        client.apply({action: "appearance", value})
    }

    function materialLabel(material) {
        switch (material) {
        case "translucent": return i18n("Translucent")
        case "decorative-glass": return i18n("Decorative glass")
        case "frosted-glass": return i18n("Frosted glass")
        case "opaque": return i18n("Opaque")
        default: return i18n("System")
        }
    }

    QtObject {
        id: sample
        readonly property var shared: ({})
        readonly property string popupMetric: "session"
        readonly property var row: ({
            id: "theme-preview",
            label: i18n("Example account"),
            providerId: "codex",
            state: "ok",
            freshness: "fresh",
            metrics: [
                {kind: "percent", window: "session", percentUsed: 42},
                {kind: "percent", window: "week", percentUsed: 65}
            ]
        })
        function iconSource() { return "office-chart-line" }
        function metricName(metric) { return metric.window === "week" ? i18n("Week") : i18n("Session") }
        function metricValue(metric) { return i18n("%1% used", metric.percentUsed) }
        function statusText() { return "" }
        function resetText() { return "" }
    }

    GridLayout {
        id: content
        width: page.availableWidth
        readonly property bool wide: width >= Kirigami.Units.gridUnit * 32
        readonly property real previewWidth: wide ? (width - columnSpacing) / 3 : width
        columns: wide ? 2 : 1
        columnSpacing: Kirigami.Units.largeSpacing * 2
        rowSpacing: Kirigami.Units.largeSpacing

        ColumnLayout {
            Layout.row: 0
            Layout.column: 0
            Layout.fillWidth: true
            Layout.minimumWidth: 0
            Layout.preferredWidth: content.wide ? content.width - content.columnSpacing - content.previewWidth : content.width

            Kirigami.Heading { level: 3; text: i18n("Theme") }

            ThemePicker {
                Layout.fillWidth: true
                catalog: page.themeCatalog
                selectedId: page.cfg_themeId
                onThemeSelected: id => { page.cfg_themeId = id }
            }

            Kirigami.FormLayout {
                Layout.fillWidth: true

                Controls.ComboBox {
                    objectName: "elfvisionEffectsMode"
                    readonly property var choices: ["off", "subtle", "full"]
                    Kirigami.FormData.label: i18n("Effects")
                    model: [i18n("Off"), i18n("Subtle"), i18n("Full")]
                    currentIndex: Math.max(0, choices.indexOf(page.cfg_effects))
                    onActivated: index => { page.cfg_effects = choices[index] }
                }

                Controls.Label {
                    Layout.fillWidth: true
                    text: i18n("Full plays each theme’s background animation when system animations are enabled.")
                    wrapMode: Text.Wrap
                }

                Controls.CheckBox {
                    text: i18n("Allow transparency")
                    checked: page.cfg_transparency
                    onToggled: page.cfg_transparency = checked
                }

                Controls.ComboBox {
                    objectName: "elfvisionPreviewMaterial"
                    readonly property var choices: ["system", "translucent", "decorative-glass", "frosted-glass"]
                    Kirigami.FormData.label: i18n("Material")
                    model: choices.map(page.materialLabel)
                    enabled: page.cfg_transparency
                    currentIndex: Math.max(0, choices.indexOf(page.cfg_material))
                    onActivated: index => { page.cfg_material = choices[index] }
                }
            }
        }

        ColumnLayout {
            Layout.row: content.wide ? 0 : 1
            Layout.column: content.wide ? 1 : 0
            Layout.fillWidth: true
            Layout.minimumWidth: 0
            Layout.preferredWidth: content.previewWidth
            Layout.alignment: Qt.AlignTop

            Kirigami.Heading { level: 3; text: i18n("Preview") }

            Controls.ComboBox {
                objectName: "elfvisionAppearancePreviewScheme"
                Layout.fillWidth: true
                readonly property var choices: ["system", "light", "dark"]
                Accessible.name: i18n("Preview color scheme")
                model: [i18n("Current color scheme"), i18n("Light"), i18n("Dark")]
                currentIndex: choices.indexOf(page.previewScheme)
                onActivated: index => { page.previewScheme = choices[index] }
            }

            Item {
                id: previewFrame
                Layout.fillWidth: true
                Layout.minimumWidth: 0
                readonly property real gutter: ["leaves", "motes"].includes(page.previewTheme.motion)
                    ? Math.max(Kirigami.Units.largeSpacing, Kirigami.Units.gridUnit * 1.3)
                    : Kirigami.Units.largeSpacing
                implicitHeight: sampleCard.implicitHeight + gutter * 2

                Canvas {
                    id: previewBackdrop
                    anchors.fill: parent
                    visible: surface.appliedMaterial !== "opaque"
                    Accessible.ignored: true
                    onVisibleChanged: if (visible) requestPaint()
                    onWidthChanged: requestPaint()
                    onHeightChanged: requestPaint()
                    Connections {
                        target: surface
                        function onAppliedMaterialChanged() { previewBackdrop.requestPaint() }
                    }

                    onPaint: {
                        if (!visible || width <= 0 || height <= 0)
                            return
                        const context = getContext("2d")
                        context.reset()
                        context.fillStyle = "#405777"
                        context.fillRect(0, 0, width, height)
                        for (const [x, y, color] of [[0.1, 0.15, "#326bbe"], [0.9, 0.35, "#ef8b63"], [0.5, 0.9, "#349a82"]]) {
                            if (page.frostPreview) {
                                const radius = Math.max(width, height) * 0.6
                                const glow = context.createRadialGradient(x * width, y * height, 0, x * width, y * height, radius)
                                glow.addColorStop(0, color)
                                glow.addColorStop(1, "transparent")
                                context.fillStyle = glow
                                context.fillRect(0, 0, width, height)
                            } else {
                                context.fillStyle = color
                                context.beginPath()
                                context.arc(x * width, y * height, Math.min(width, height) * 0.36, 0, 2 * Math.PI)
                                context.fill()
                            }
                        }
                    }
                }

                PopupSurface {
                    id: surface
                    objectName: "elfvisionAppearancePreviewSurface"
                    anchors.fill: parent
                    theme: page.previewTheme
                    material: page.cfg_material
                    effects: page.cfg_effects
                    transparency: page.cfg_transparency
                    readingInset: previewFrame.gutter
                    // A soft example background illustrates the native material in settings.
                    nativeSurface: page.illustrateFrost || (page.themeCatalog?.frostedSupported ?? false)
                    active: page.visible && (page.Window.window?.visible ?? false)
                }

                QuotaCard {
                    id: sampleCard
                    objectName: "elfvisionAppearancePreview"
                    x: previewFrame.gutter
                    y: previewFrame.gutter
                    width: Math.max(0, parent.width - previewFrame.gutter * 2)
                    view: sample
                    row: sample.row
                    visualTheme: page.previewTheme
                    palette.window: visualTheme.bg
                    palette.windowText: visualTheme.fg
                    palette.base: visualTheme.surface
                    palette.text: visualTheme.fg
                    palette.button: visualTheme.surface2
                    palette.buttonText: visualTheme.fg
                    palette.highlight: visualTheme.accent
                    palette.highlightedText: visualTheme.accentFg
                }
            }

            Controls.Label {
                Layout.fillWidth: true
                text: i18n("Quota window material: %1", page.materialLabel(page.popupMaterial))
                wrapMode: Text.Wrap
            }

            Controls.Label {
                Layout.fillWidth: true
                visible: page.frostPreview
                text: page.popupMaterial === "frosted-glass"
                    ? i18n("This preview uses an example background. The quota window blurs your desktop.")
                    : i18n("This preview simulates blur. The quota window uses the material shown above because Plasma’s Blur effect is unavailable.")
                wrapMode: Text.Wrap
            }
        }

        ColumnLayout {
            Layout.row: content.wide ? 1 : 2
            Layout.column: 0
            Layout.fillWidth: true
            Layout.minimumWidth: 0
            Layout.preferredWidth: content.wide ? content.width - content.columnSpacing - content.previewWidth : content.width

            Kirigami.Heading { level: 3; text: i18n("Shared preferences") }

            Kirigami.FormLayout {
                Layout.fillWidth: true

                Controls.ComboBox {
                    objectName: "elfvisionSharedColorScheme"
                    readonly property var choices: ["system", "light", "dark"]
                    Kirigami.FormData.label: i18n("Color scheme")
                    model: [i18n("System"), i18n("Light"), i18n("Dark")]
                    enabled: page.editable
                    currentIndex: Math.max(0, choices.indexOf(page.colorScheme))
                    onActivated: index => page.updateShared({colorScheme: choices[index]})
                }

                Controls.ComboBox {
                    readonly property var choices: ["system", "12h", "24h"]
                    Kirigami.FormData.label: i18n("Clock format")
                    model: [i18n("System"), i18n("12-hour"), i18n("24-hour")]
                    enabled: page.editable
                    currentIndex: Math.max(0, choices.indexOf(page.config.appearance?.clockFormat))
                    onActivated: index => page.updateShared({clockFormat: choices[index]})
                }

                Controls.Label {
                    Layout.fillWidth: true
                    text: page.ready && page.config.profile
                        ? i18n("Color scheme and clock format are shared with other Elfvision interfaces and take effect immediately.")
                        : i18n("Open Accounts to start the configuration service and set up a profile to change the shared color scheme and clock format.")
                    wrapMode: Text.Wrap
                }
            }

            Kirigami.InlineMessage {
                Layout.fillWidth: true
                visible: Boolean(page.client?.error)
                type: Kirigami.MessageType.Error
                text: i18n("Could not save the shared appearance settings. Review the current values and try again.")
            }
        }
    }
}
