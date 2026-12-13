import QtQuick
import QtQuick.Controls as Controls
import QtQuick.Layouts
import org.kde.kirigami as Kirigami
import "presentation.mjs" as Presentation

ColumnLayout {
    id: details
    required property var limits
    property bool truncated: false
    readonly property int previewSize: 6
    readonly property var groups: Presentation.geminiLimitGroups(limits)
    readonly property int scopeIndex: Math.max(0, groups.findIndex(group => group.key === scopeKey))
    readonly property var filteredRows: {
        const query = modelSearch.text.trim().toLowerCase()
        const rows = groups[scopeIndex]?.rows ?? []
        return query ? rows.filter(row => modelName(row).toLowerCase().includes(query)) : rows
    }
    readonly property var shownRows: showAll ? filteredRows : filteredRows.slice(0, previewSize)
    readonly property var columns: [
        {unit: "rpm", short: i18n("Req/min"), name: i18n("Requests per minute")},
        {unit: "itpm", short: i18n("Tok/min"), name: i18n("Input tokens per minute")},
        {unit: "rpd", short: i18n("Req/day"), name: i18n("Requests per day")}
    ]
    readonly property real valueWidth: Math.max(38, Math.min(80, width * 0.19))
    property string scopeKey
    property bool showAll: false

    spacing: Kirigami.Units.smallSpacing

    function modelName(row) {
        return row.model || i18n("Project default")
    }

    function scopeName(group) {
        const tiers = {"free tier": i18n("Free tier"), "paid tier 1": i18n("Tier 1"),
            "paid tier 2": i18n("Tier 2"), "paid tier 3": i18n("Tier 3")}
        const tier = tiers[group.tier] ?? i18n("Unspecified tier")
        return group.location ? i18n("%1 · %2", tier, group.location) : tier
    }

    Controls.Label {
        text: details.groups.length === 1 && details.groups[0].tier
            ? i18n("Configured limits · %1", details.scopeName(details.groups[0]))
            : i18n("Configured limits")
        font.bold: true
        textFormat: Text.PlainText
        Layout.fillWidth: true
        wrapMode: Text.Wrap
    }

    GridLayout {
        Layout.fillWidth: true
        columns: width >= 340 && scopePicker.visible ? 2 : 1
        columnSpacing: Kirigami.Units.smallSpacing
        rowSpacing: Kirigami.Units.smallSpacing

        Controls.ComboBox {
            id: scopePicker
            objectName: "elfvisionGeminiScope"
            visible: details.groups.length > 1
            Layout.fillWidth: true
            model: details.groups.map(group => details.scopeName(group))
            currentIndex: details.scopeIndex
            Accessible.name: i18n("Quota tier and region")
            onActivated: index => {
                details.scopeKey = details.groups[index].key
                details.showAll = false
            }
        }
        Controls.TextField {
            id: modelSearch
            objectName: "elfvisionGeminiModelSearch"
            Layout.fillWidth: true
            placeholderText: scopePicker.visible ? i18n("Find model in this group") : i18n("Find model")
            Accessible.name: placeholderText
            onTextChanged: details.showAll = false
        }
    }

    RowLayout {
        Layout.fillWidth: true
        visible: details.shownRows.length > 0
        spacing: Kirigami.Units.smallSpacing

        Controls.Label {
            Layout.fillWidth: true
            text: i18n("Model")
            font.pointSize: Kirigami.Theme.smallFont.pointSize
        }
        Repeater {
            model: details.columns
            delegate: Controls.Label {
                required property var modelData
                Layout.preferredWidth: details.valueWidth
                Layout.minimumWidth: 0
                horizontalAlignment: Text.AlignRight
                text: modelData.short
                font.pointSize: Kirigami.Theme.smallFont.pointSize
                wrapMode: Text.Wrap
                Accessible.name: modelData.name
            }
        }
    }

    ColumnLayout {
        Layout.fillWidth: true
        spacing: Math.max(2, Kirigami.Units.smallSpacing / 2)
        Repeater {
            model: details.shownRows

            delegate: ColumnLayout {
                id: modelRow
                required property var modelData
                required property int index
                readonly property string modelLabel: details.modelName(modelData)
                Layout.fillWidth: true
                spacing: Math.max(2, Kirigami.Units.smallSpacing / 2)

                Rectangle {
                    visible: modelRow.index > 0
                    Layout.fillWidth: true
                    implicitHeight: 1
                    color: Kirigami.Theme.textColor
                    opacity: 0.25
                }
                RowLayout {
                    Layout.fillWidth: true
                    spacing: Kirigami.Units.smallSpacing
                    Controls.Label {
                        Layout.fillWidth: true
                        Layout.minimumWidth: 0
                        text: modelRow.modelLabel
                        textFormat: Text.PlainText
                        wrapMode: Text.WrapAtWordBoundaryOrAnywhere
                        font.pointSize: Kirigami.Theme.smallFont.pointSize
                    }
                    Repeater {
                        model: details.columns
                        delegate: Controls.Label {
                            id: valueLabel
                            required property var modelData
                            readonly property var values: modelRow.modelData[modelData.unit]
                            readonly property string formatted: values.map(value => value.toLocaleString(Qt.locale(), "f", 0)).join(" / ")
                            Layout.preferredWidth: details.valueWidth
                            Layout.minimumWidth: 0
                            font.pointSize: Kirigami.Theme.smallFont.pointSize
                            horizontalAlignment: Text.AlignRight
                            wrapMode: Text.WrapAtWordBoundaryOrAnywhere
                            text: formatted || "–"
                            Accessible.name: i18n("%1, %2, %3", modelRow.modelLabel, modelData.name,
                                formatted || i18n("Not reported"))
                        }
                    }
                }
            }
        }
    }

    Controls.Label {
        visible: details.filteredRows.length === 0
        text: i18n("No models match this search.")
        Layout.fillWidth: true
        wrapMode: Text.Wrap
    }

    Controls.Button {
        objectName: "elfvisionGeminiShowMore"
        visible: details.filteredRows.length > details.previewSize
        text: details.showAll ? i18n("Show fewer models") :
            i18np("Show %1 more model", "Show %1 more models", details.filteredRows.length - details.previewSize)
        onClicked: details.showAll = !details.showAll
    }

    Controls.Label {
        visible: details.truncated
        text: i18n("Showing only some configured limits.")
        font.pointSize: Kirigami.Theme.smallFont.pointSize
        Layout.fillWidth: true
        wrapMode: Text.Wrap
    }
}
