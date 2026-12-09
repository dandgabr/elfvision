import QtQuick
import org.kde.kirigami as Kirigami
import "themePresentation.mjs" as Appearance
import "decorationPainting.mjs" as Painting

Item {
    id: root

    required property var theme
    property string material: "system"
    property string effects: "subtle"
    property bool transparency: true
    property bool nativeSurface: false
    property bool active: visible
    property int animationDuration: Kirigami.Units.shortDuration
    // Source checkouts can use the same artwork as the QML resource in a packaged applet.
    readonly property url leafSource: Qt.resolvedUrl(Qt.resolvedUrl(".").toString().startsWith("qrc:")
        ? "leaves.svg" : "../../icons/theme-effects/leaves.svg")
    readonly property string appliedMaterial: Appearance.appliedMaterial(theme, material, transparency, nativeSurface)
    readonly property real tintOpacity: appliedMaterial === "opaque" ? 1 : Appearance.readingOpacity(theme)
    readonly property int motionDuration: Appearance.motionDuration(effects, active && visible, animationDuration)
    readonly property bool decorated: active && visible && effects !== "off" && theme.origin !== "local"
    readonly property bool ambient: decorated && motionDuration > 0 && effects === "full"
    readonly property int particles: ambient && (theme.motion === "leaves" || theme.motion === "motes")
        ? theme.particleCount : 0
    readonly property string optics: Appearance.optics(theme, appliedMaterial, decorated, ambient)
    readonly property bool movingOptics: ambient && optics !== ""
        && (theme.motion === "gradient" || theme.motion === "pulse")
    readonly property bool interaction: decorated && motionDuration > 0
        && theme.motion !== "none" && (effects === "subtle" || theme.motion === "interaction")
    property real seconds: 0

    clip: true
    Accessible.ignored: true

    function startInteraction() {
        if (interaction)
            entrance.restart()
        else {
            entrance.stop()
            edge.opacity = 0
        }
    }

    onInteractionChanged: startInteraction()
    onThemeChanged: startInteraction()
    Component.onCompleted: startInteraction()

    Rectangle {
        visible: root.appliedMaterial === "opaque"
        anchors.fill: parent
        radius: root.theme.radius
        color: root.theme.bg
    }

    Item {
        anchors.fill: parent
        visible: root.decorated

        Canvas {
            id: optical
            anchors.fill: parent
            visible: root.optics !== ""
            readonly property var paintTheme: root.theme
            readonly property string paintPreset: root.optics
            opacity: root.movingOptics
                ? 0.80 + 0.20 * Math.sin(root.seconds * (root.theme.motion === "pulse" ? 1.9 : 0.72)) : 1

            transform: Translate {
                x: root.movingOptics && root.theme.motion === "gradient" ? Math.sin(root.seconds * 0.5) * 8 : 0
                y: root.movingOptics && root.theme.motion === "gradient" ? Math.sin(root.seconds * 0.35) * 6 : 0
            }

            onPaintThemeChanged: requestPaint()
            onPaintPresetChanged: requestPaint()
            onVisibleChanged: if (visible) requestPaint()
            onWidthChanged: requestPaint()
            onHeightChanged: requestPaint()
            onPaint: {
                const context = getContext("2d")
                context.clearRect(0, 0, width, height)
                if (width <= 0 || height <= 0)
                    return
                Painting.paintOptics(context, paintPreset, [paintTheme.accent, paintTheme.border, paintTheme.fg],
                    width, height, (value, alpha) => {
                        const color = Qt.color(value)
                        return Qt.rgba(color.r, color.g, color.b, alpha)
                    })
            }
        }

        Canvas {
            anchors.fill: parent
            visible: root.decorated && paintTheme.texture !== "none"
            readonly property var paintTheme: root.theme

            onPaintThemeChanged: requestPaint()
            onVisibleChanged: if (visible) requestPaint()
            onWidthChanged: requestPaint()
            onHeightChanged: requestPaint()
            onPaint: {
                const context = getContext("2d")
                context.clearRect(0, 0, width, height)
                if (visible)
                    Painting.paintTexture(context, paintTheme, width, height)
            }
        }

    }

    // One rounded tint across the whole popup. In glass modes the desktop and
    // decoration are both below this tint, so text contrast holds at the edges too.
    Rectangle {
        anchors.fill: parent
        radius: root.theme.radius
        color: {
            const base = Qt.color(root.theme.bg)
            const alpha = root.appliedMaterial !== "opaque" ? root.tintOpacity
                : root.decorated ? Appearance.decorationVeil(root.theme, root.optics, root.theme.texture !== "none") : 0
            return Qt.rgba(base.r, base.g, base.b, alpha)
        }
        border.color: root.theme.border
        border.width: root.theme.borderWidth
    }

    Item {
        anchors.fill: parent

        Repeater {
            model: root.particles

            delegate: Item {
                required property int index
                readonly property string kind: root.theme.motion
                readonly property bool leaf: kind === "leaves"
                readonly property real lane: 2 + index % 3
                readonly property real drift: Math.sin(root.seconds * 0.35 + index * 1.7) * 2
                readonly property real travel: Math.max(0, root.height - height - 12)
                objectName: "elfvisionParticle" + index
                width: leaf ? 14 + index % 3 * 4 : 3 + index % 2
                height: width
                x: index % 2 ? root.width - width - lane - drift : lane + drift
                y: 6 + (travel * (index / Math.max(1, root.particles)) + root.seconds * (12 + index % 4 * 3))
                    % Math.max(1, travel)
                rotation: leaf ? Math.sin(root.seconds * 0.24 + index) * 18 : 0

                Image {
                    objectName: "elfvisionLeafSprite"
                    anchors.fill: parent
                    source: parent.leaf ? root.leafSource : ""
                    opacity: 0.68
                }

                Rectangle {
                    anchors.fill: parent
                    visible: !parent.leaf
                    radius: width / 2
                    color: root.theme.focus
                    opacity: 0.6
                }
            }
        }
    }

    Rectangle {
        id: edge
        anchors.fill: parent
        color: "transparent"
        radius: root.theme.radius
        border.color: root.theme.focus
        border.width: root.theme.borderWidth
        opacity: 0

        NumberAnimation on opacity {
            id: entrance
            running: false
            from: 0.32
            to: 0
            duration: root.motionDuration
        }
    }

    Timer {
        property double started: 0
        interval: 34
        repeat: true
        running: root.particles > 0 || root.movingOptics
        onRunningChanged: {
            started = Date.now()
            root.seconds = 0
        }
        onTriggered: root.seconds = (Date.now() - started) / 1000
    }
}
