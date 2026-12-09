import org.kde.plasma.configuration

ConfigModel {
    ConfigCategory {
        name: i18n("Accounts")
        icon: "preferences-system-users"
        source: "ConfigGeneral.qml"
    }
    ConfigCategory {
        name: i18n("Indicator")
        icon: "view-visible"
        source: "ConfigIndicator.qml"
    }
    ConfigCategory {
        name: i18n("Quota window")
        icon: "view-list-details"
        source: "ConfigPopup.qml"
    }
    ConfigCategory {
        name: i18n("Appearance")
        icon: "preferences-desktop-theme"
        source: "ConfigAppearance.qml"
    }
    ConfigCategory {
        name: i18n("Alerts")
        icon: "notifications"
        source: "ConfigAlerts.qml"
    }
    ConfigCategory {
        name: i18n("Help and reset")
        icon: "help-contents"
        source: "ConfigAbout.qml"
    }
}
