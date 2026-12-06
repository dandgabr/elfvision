import QtQuick
import QtQuick.Controls as Controls
import QtQuick.Layouts
import org.kde.kirigami as Kirigami

Kirigami.FormLayout {
    id: form
    property alias cfg_demo: demo.checked
    property alias cfg_profile: profile.text

    Controls.CheckBox {
        id: demo
        Kirigami.FormData.label: i18n("Data source:")
        text: i18n("Demo")
    }

    Controls.TextField {
        id: profile
        Kirigami.FormData.label: i18n("Live profile ID:")
        enabled: !demo.checked
        maximumLength: 36
        placeholderText: i18n("Profile ID from elfvision status --json")
    }
}
