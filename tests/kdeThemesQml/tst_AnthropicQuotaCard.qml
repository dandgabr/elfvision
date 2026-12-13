import QtQuick
import QtTest
import "../../desktop/kde" as Elfvision

TestCase {
    name: "AnthropicQuotaCard"
    when: windowShown
    visible: true
    width: 280
    height: 720

    function i18n(text, ...args) { return args.reduce((value, arg, i) => value.replace("%" + (i + 1), String(arg)), text) }
    function i18np(singular, plural, count) { return i18n(count === 1 ? singular : plural, count) }

    Elfvision.QuotaCard {
        id: card
        width: parent.width
        row: ({
            label: "Anthropic API", providerId: "anthropic-api", state: "ok", freshness: "fresh",
            quotaAvailability: "awaiting_data", metrics: [],
            configuredLimits: [
                {name: "Usage tier", unit: "usd_month", value: 250},
                {name: "Claude Sonnet", unit: "rpm", value: 0},
                {name: "Claude Sonnet", unit: "itpm", value: 100000},
                {name: "Claude Sonnet", unit: "otpm", value: 30000},
                ...Array.from({length: 6}, (_, index) => ({name: "Claude group " + index, unit: "rpm", value: 100}))
            ]
        })
        view: ({
            shared: {alertRules: {}}, autoOpen: true,
            statusText: () => "", resetText: () => "", metricName: () => "", metricValue: () => "",
            iconSource: () => "", readingAge: () => ""
        })
    }

    function test_limitsStayVisibleWhileCostsArePending() {
        verify(card.anthropicCostPending)
        compare(card.anthropicLimits.length, 7)
        compare(card.anthropicLimits[0].limits.map(limit => limit.values[0]), [0, 100000, 30000])
        mouseClick(findChild(card, "elfvisionQuotaDisclosure"))
        verify(card.showDetails)
        const group = findChild(card, "elfvisionAnthropicLimitGroup")
        verify(group.visible)
        tryVerify(() => group.width <= card.width)
        const cap = findChild(card, "elfvisionAnthropicCap")
        verify(cap.visible)
        verify(cap.text.includes("250"))
        verify(findChild(card, "elfvisionAnthropicCreditBalance").visible)
        const expand = findChild(card, "elfvisionAnthropicShowMore")
        verify(expand.visible)
        mouseClick(expand)
        verify(card.showAllAnthropicLimits)
    }
}
