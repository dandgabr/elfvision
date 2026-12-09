import QtQuick
import QtTest
import "../../desktop/kde" as Elfvision
import "../../desktop/kde/themePresentation.mjs" as Appearance

TestCase {
    name: "PopupSurface"
    when: windowShown
    width: 140
    height: 120

    Rectangle {
        id: wallpaper
        anchors.fill: parent
        color: "black"
        Elfvision.PopupSurface {
            id: surface
            anchors.fill: parent
            theme: Appearance.theme([], "system-plasma", "light")
        }
    }

    function cleanup() {
        surface.material = "system"
        surface.transparency = true
        surface.nativeSurface = false
        surface.active = true
        surface.effects = "subtle"
    }

    function test_fallbackAndMotion() {
        surface.material = "frosted-glass"
        compare(surface.appliedMaterial, "translucent")
        surface.nativeSurface = true
        compare(surface.appliedMaterial, "frosted-glass")
        surface.transparency = false
        compare(surface.appliedMaterial, "opaque")
        surface.active = false
        compare(surface.motionDuration, 0)
    }

    function test_opaquePaintIsIndependentOfWallpaper() {
        surface.effects = "off"
        surface.material = "translucent"
        surface.transparency = false
        compare(surface.motionDuration, 0)
        verify(waitForRendering(wallpaper))
        const onBlack = grabImage(wallpaper).pixel(70, 60)
        wallpaper.color = "white"
        verify(waitForRendering(wallpaper))
        const onWhite = grabImage(wallpaper).pixel(70, 60)
        compare(onBlack, onWhite)
        compare(onWhite, "#ffffff")
    }
}
