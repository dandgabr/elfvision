import QtQuick
import org.kde.kirigami as Kirigami
import "themePresentation.mjs" as Appearance

Item {
    id: root

    required property var theme
    property string material: "system"
    property string effects: "subtle"
    property bool transparency: true
    property bool nativeSurface: false
    property bool active: visible
    readonly property string appliedMaterial: Appearance.appliedMaterial(theme, material, transparency, nativeSurface)
    readonly property int motionDuration: Appearance.motionDuration(effects, active && visible, Kirigami.Units.shortDuration)
    readonly property bool ornamental: effects === "full" && (theme.optical.length > 0 || theme.texture !== "none")
    readonly property bool ambient: ornamental && motionDuration > 0 && ["gradient", "pulse", "motes", "leaves"].includes(theme.motion)

    Rectangle {
        anchors.fill: parent
        radius: root.theme.radius
        color: root.theme.bg
        visible: root.appliedMaterial === "opaque"
    }

    Rectangle {
        id: sheen
        anchors.fill: parent
        radius: root.theme.radius
        visible: root.appliedMaterial === "decorative-glass" || root.ornamental
        opacity: root.effects === "off" ? 0.12 : 0.32
        gradient: Gradient {
            orientation: root.theme.optical === "mesh" ? Gradient.Horizontal : Gradient.Vertical
            GradientStop { position: 0; color: root.theme.accent }
            GradientStop { position: 0.5; color: "transparent" }
            GradientStop { position: 1; color: root.theme.optical === "pearlescent" ? root.theme.focus : "transparent" }
        }
        SequentialAnimation on opacity {
            running: root.ambient && sheen.visible
            loops: Animation.Infinite
            NumberAnimation { to: 0.15; duration: 1400; easing.type: Easing.InOutSine }
            NumberAnimation { to: 0.32; duration: 1400; easing.type: Easing.InOutSine }
        }
    }

    // The measured tint always sits above any decoration or native background.
    Rectangle {
        id: readingSurface
        anchors.fill: parent
        radius: root.theme.radius
        readonly property real tint: (root.appliedMaterial === "opaque" && !sheen.visible) ? 1 : Appearance.readingOpacity(root.theme)
        color: Qt.rgba(base.r, base.g, base.b, tint)
        property color base: root.theme.bg
        border.color: root.theme.border
        border.width: root.theme.borderWidth
        Behavior on color {
            enabled: root.motionDuration > 0
            ColorAnimation { duration: root.motionDuration }
        }
    }
}
