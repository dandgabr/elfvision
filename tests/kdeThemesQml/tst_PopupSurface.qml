import QtQuick
import QtTest
import "../../desktop/kde" as Elfvision
import "../../desktop/kde/themePresentation.mjs" as Appearance

TestCase {
    id: testCase
    name: "PopupSurface"
    when: windowShown
    visible: true
    width: 140
    height: 120
    property var sample: Appearance.theme([], "system-plasma", "light")

    Rectangle {
        id: wallpaper
        anchors.fill: parent
        color: "black"
        Elfvision.PopupSurface {
            id: surface
            anchors.fill: parent
            theme: testCase.sample
            animationDuration: 120
        }
    }

    function cleanup() {
        sample = Appearance.theme([], "system-plasma", "light")
        surface.material = "system"
        surface.transparency = true
        surface.nativeSurface = false
        surface.active = true
        surface.effects = "subtle"
        surface.animationDuration = 120
        wallpaper.color = "black"
    }

    function test_frostedAuroraKeepsOneTranslucentSurface() {
        sample = Object.assign({}, Appearance.theme([], "system-plasma", "dark"), {
            bg: "#18152f", fg: "#f8f1ff", muted: "#c5b6de",
            accent: "#c2a4ff", border: "#8e78b1", optical: "mesh",
            preferredMaterial: "decorative-glass", opacity: 0.74
        })
        surface.nativeSurface = true
        surface.material = "frosted-glass"
        surface.effects = "subtle"
        compare(surface.appliedMaterial, "frosted-glass")
        compare(surface.optics, "mesh")
        wait(surface.motionDuration + 20)
        const dark = grabImage(wallpaper)
        wallpaper.color = "white"
        tryCompare(wallpaper, "color", "#ffffff")
        wait(50)
        const light = grabImage(wallpaper)
        for (const y of [35, 60, 95]) {
            verify(Math.abs(light.red(15, y) - light.red(16, y)) < 4, "the side gutter has no rectangular seam")
            verify(light.red(70, y) - dark.red(70, y) >= 35, "the backdrop remains visible through the center")
        }
    }

    function selectEffect(texture, motion, count, optical) {
        sample = Object.assign({}, sample, {texture, motion, particleCount: count, optical})
    }

    function test_particles() {
        selectEffect("paper", "leaves", 8, "")
        surface.effects = "full"
        verify(waitForRendering(wallpaper))
        compare(surface.theme.motion, "leaves")
        compare(surface.decorated, true)
        compare(surface.motionDuration, 120)
        compare(surface.particles, 8, "the Organic profile renders actual leaf sprites")
        tryVerify(() => Boolean(findChild(surface, "elfvisionParticle0")))
        const first = findChild(surface, "elfvisionParticle0")
        compare(first.kind, "leaves")
        const initialY = first.y
        tryVerify(() => first.y !== initialY)

        surface.active = false
        tryVerify(() => !findChild(surface, "elfvisionParticle0"))
        surface.active = true
        surface.effects = "subtle"
        verify(!findChild(surface, "elfvisionParticle0"))
        verify(surface.interaction)

        selectEffect("none", "motes", 4, "")
        surface.effects = "full"
        surface.animationDuration = 0
        compare(surface.particles, 0)
        surface.animationDuration = 120
        tryVerify(() => Boolean(findChild(surface, "elfvisionParticle3")))
        compare(findChild(surface, "elfvisionParticle0").kind, "motes")
        verify(!findChild(surface, "elfvisionParticle4"))
    }

    function test_staticTexturePaints_data() {
        return ["paper", "grain", "scanlines", "grid", "botanical", "strokes", "chamfer"].map(
            texture => ({tag: texture, texture}))
    }

    function test_staticTexturePaints(data) {
        selectEffect(data.texture, "interaction", 0, "")
        surface.effects = "off"
        verify(waitForRendering(wallpaper))
        const blank = grabImage(wallpaper)
        surface.effects = "subtle"
        wait(surface.motionDuration + 20)
        tryVerify(() => !grabImage(wallpaper).equals(blank))
    }

    function test_opticalLayers_data() {
        return [
            {tag: "glass", preset: "", material: "decorative-glass", motion: "interaction", moving: false},
            {tag: "mesh", preset: "mesh", material: "opaque", motion: "gradient", moving: true},
            {tag: "foil", preset: "pearlescent", material: "opaque", motion: "interaction", moving: false},
            {tag: "gradient", preset: "", material: "opaque", motion: "gradient", moving: true},
            {tag: "pulse", preset: "", material: "opaque", motion: "pulse", moving: true},
        ]
    }

    function test_opticalLayers(data) {
        selectEffect("none", data.motion, 0, data.preset)
        surface.material = data.material
        surface.effects = "off"
        verify(waitForRendering(wallpaper))
        const blank = grabImage(wallpaper)
        surface.effects = "full"
        if (surface.interaction)
            wait(surface.motionDuration + 20)
        tryVerify(() => !grabImage(wallpaper).equals(blank))
        compare(surface.movingOptics, data.moving)
        const elapsed = surface.seconds
        if (data.moving)
            tryVerify(() => surface.seconds > elapsed)
        surface.active = false
        compare(surface.seconds, 0)
    }

    function test_fallbackAndMotion() {
        surface.material = "frosted-glass"
        compare(surface.appliedMaterial, "decorative-glass")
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
