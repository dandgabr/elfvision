import QtQuick
import QtQuick.Controls as Controls
import org.kde.kirigami as Kirigami
import org.kde.plasma.plasmoid

Controls.ScrollView {
    id: page

    property string title
    property var client
    property bool useService: true
    property bool inlineEditor: false
    property bool demoList: false
    property var editKeys: []
    property var initialValues: ({})
    // Plasma supplies every schema value (including defaults) to every category.
    property bool cfg_demo: false
    property bool cfg_demoDefault: false
    property string cfg_profile: ""
    property string cfg_profileDefault: ""
    property int cfg_barCount: 3
    property int cfg_barCountDefault: 3
    property string cfg_barCompact: "auto"
    property string cfg_barCompactDefault: "auto"
    property string cfg_barMetric: "session"
    property string cfg_barMetricDefault: "session"
    property string cfg_barLiveMode: "auto"
    property string cfg_barLiveModeDefault: "auto"
    property string cfg_barDemoMode: "auto"
    property string cfg_barDemoModeDefault: "auto"
    property string cfg_barLiveIds: "[]"
    property string cfg_barLiveIdsDefault: "[]"
    property string cfg_barDemoIds: "[]"
    property string cfg_barDemoIdsDefault: "[]"
    property string cfg_popupLiveOrder: "[]"
    property string cfg_popupLiveOrderDefault: "[]"
    property string cfg_popupDemoOrder: "[]"
    property string cfg_popupDemoOrderDefault: "[]"
    property string cfg_popupLiveHidden: "[]"
    property string cfg_popupLiveHiddenDefault: "[]"
    property string cfg_popupDemoHidden: "[]"
    property string cfg_popupDemoHiddenDefault: "[]"
    property int cfg_popupWidth: 0
    property int cfg_popupWidthDefault: 0
    property int cfg_popupMaxHeight: 0
    property int cfg_popupMaxHeightDefault: 0
    property string cfg_resetFormat: "short"
    property string cfg_resetFormatDefault: "short"
    property string cfg_popupMetric: "session"
    property string cfg_popupMetricDefault: "session"
    property bool cfg_autoOpen: true
    property bool cfg_autoOpenDefault: true
    property string cfg_effects: "subtle"
    property string cfg_effectsDefault: "subtle"
    property bool cfg_transparency: true
    property bool cfg_transparencyDefault: true
    property string cfg_material: "system"
    property string cfg_materialDefault: "system"
    property string cfg_themeId: "system-plasma"
    property string cfg_themeIdDefault: "system-plasma"

    readonly property var presentationKeys: [
        "barCount", "barCompact", "barMetric", "barLiveMode", "barDemoMode",
        "barLiveIds", "barDemoIds", "popupLiveOrder", "popupDemoOrder", "popupLiveHidden",
        "popupDemoHidden", "popupWidth", "popupMaxHeight", "resetFormat", "popupMetric",
        "autoOpen", "effects", "transparency", "material", "themeId"
    ]

    readonly property var config: client?.configuration ?? ({})
    readonly property bool ready: client?.state === "ready"
    readonly property bool editable: ready && Boolean(config.profile) && !client.busy
    readonly property var accounts: demoList ? orderAccounts(config.demo?.connectors ?? [], config.demo?.order ?? [])
        : (config.connectors ?? [])
    readonly property var metrics: [
        {key: "session", label: i18n("Session")},
        {key: "week", label: i18n("Week")},
        {key: "most-used", label: i18n("Most used")}
    ]

    signal accountsRequested()

    padding: Kirigami.Units.largeSpacing
    contentWidth: availableWidth
    implicitWidth: Kirigami.Units.gridUnit * 27
    implicitHeight: Kirigami.Units.gridUnit * 21

    function syncOtherDrafts() {
        const configuration = Plasmoid.configuration
        for (const key of configuration.keys()) {
            if (("cfg_" + key) in page && !editKeys.includes(key))
                page["cfg_" + key] = configuration[key]
        }
    }

    function saveConfig() {
        const configuration = Plasmoid.configuration
        const initial = {}
        for (const key of editKeys) {
            const propertyName = "cfg_" + key
            if (page[propertyName] === initialValues[key])
                page[propertyName] = configuration[key]
            initial[key] = page[propertyName]
        }
        initialValues = initial
        syncOtherDrafts()
    }

    function loadDraft(configuration) {
        const initial = {}
        for (const key of editKeys) {
            page["cfg_" + key] = configuration[key]
            initial[key] = configuration[key]
        }
        initialValues = initial
    }

    function applyDraft(configuration) {
        for (const key of editKeys) {
            const value = page["cfg_" + key]
            if (value !== initialValues[key])
                configuration[key] = value
        }
        configuration.writeConfig()
    }

    function ids(serialized) {
        try {
            const array = JSON.parse(serialized)
            return Array.isArray(array) ? Array.from(new Set(array.filter(id => typeof id === "string"))) : []
        } catch (error) {
            return []
        }
    }

    function orderAccounts(rows, order) {
        const ranks = new Map(order.map((id, index) => [id, index]))
        return Array.from(rows).sort((a, b) => (ranks.get(a.id) ?? order.length)
            - (ranks.get(b.id) ?? order.length))
    }

    function moveId(order, index, delta) {
        const target = index + delta
        if (target < 0 || target >= order.length)
            return order
        const moved = order.slice()
        const [id] = moved.splice(index, 1)
        moved.splice(target, 0, id)
        return moved
    }

    Component.onCompleted: {
        const initial = {}
        for (const key of editKeys)
            initial[key] = Plasmoid.configuration[key]
        initialValues = initial

        if (useService) {
            if (!client)
                client = Plasmoid.configClient(page)
            if (visible)
                client.open()
        }
    }

    onVisibleChanged: {
        if (useService && client) {
            if (visible)
                client.open()
            else
                client.close()
        }
    }
}
