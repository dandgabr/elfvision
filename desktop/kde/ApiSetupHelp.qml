import QtQuick
import QtQuick.Controls as Controls
import QtQuick.Layouts
import org.kde.kirigami as Kirigami

ColumnLayout {
    required property var steps
    spacing: Kirigami.Units.smallSpacing

    Repeater {
        model: steps
        delegate: ColumnLayout {
            required property var modelData
            required property int index
            Layout.fillWidth: true
            spacing: Kirigami.Units.smallSpacing / 2

            Controls.Label {
                Layout.fillWidth: true
                text: i18n("%1. %2", index + 1, modelData.text)
                textFormat: Text.PlainText
                wrapMode: Text.Wrap
            }

            Kirigami.LinkButton {
                objectName: "elfvisionApiSetupLink"
                visible: Boolean(modelData.url)
                text: modelData.label ?? ""
                onClicked: Qt.openUrlExternally(modelData.url)
            }
        }
    }
}
