import QtQuick
import QtTest
import "../../desktop/kde" as Elfvision

TestCase {
    id: testCase
    name: "GeminiQuotaDetails"
    when: windowShown
    visible: true
    width: 270
    height: 440

    // Plasma installs these in the applet's QML context.
    function i18n(text, ...args) { return args.reduce((value, arg, i) => value.replace("%" + (i + 1), String(arg)), text) }
    function i18np(singular, plural, count) { return i18n(count === 1 ? singular : plural, count) }

    Elfvision.GeminiQuotaDetails {
        id: details
        width: parent.width
        limits: Array.from({length: 12}, (_, index) => ({
            name: "gemini-model-" + String(index).padStart(2, "0") + " · free tier",
            unit: "rpm",
            value: index * 50
        })).concat([{name: "gemini-paid · paid tier 1", unit: "itpm", value: 300000}])
    }

    function test_previewSearchAndDisclosure() {
        compare(details.groups.length, 2)
        compare(details.shownRows.length, 6)
        const button = findChild(details, "elfvisionGeminiShowMore")
        verify(button.visible)
        mouseClick(button)
        compare(details.shownRows.length, 12)
        mouseClick(button)
        compare(details.shownRows.length, 6)
        const search = findChild(details, "elfvisionGeminiModelSearch")
        search.forceActiveFocus()
        search.text = "model-10"
        compare(details.shownRows.length, 1)
        compare(details.shownRows[0].rpm[0], 500)
        verify(search.activeFocus)
        details.scopeKey = details.groups[1].key
        search.text = ""
        compare(details.shownRows[0].model, "gemini-paid")
    }
}
