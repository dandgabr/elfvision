#include "notifications.h"

#include <KConfigGroup>
#include <KLocalizedString>
#include <KNotification>
#include <KSharedConfig>

#include <QUuid>

using namespace Qt::StringLiterals;

namespace
{
constexpr auto domain = "plasma_applet_io.github.dandgabr.elfvision";

KConfigGroup settings()
{
    return KConfigGroup(KSharedConfig::openConfig(u"elfvision-plasmarc"_s, KConfig::SimpleConfig), u"Notifications"_s);
}
}

Notifications::Notifications()
    : m_enabled(settings().readEntry("Enabled", false))
{
}

Notifications &Notifications::instance()
{
    static Notifications notifications;
    return notifications;
}

void Notifications::setEnabled(bool enabled)
{
    if (m_enabled == enabled)
        return;
    auto config = settings();
    if (config.isEntryImmutable("Enabled"))
        return;
    config.writeEntry("Enabled", enabled);
    if (!config.sync())
        return;
    m_enabled = enabled;
    Q_EMIT enabledChanged();
}

void Notifications::observe(QObject *applet, const QString &profile, bool demo, const QVariantList &alerts)
{
    const auto id = QUuid::fromString(profile);
    const auto scope = demo ? u"demo"_s : id.isNull() ? QString() : id.toString(QUuid::WithoutBraces);
    const auto events = m_history.observe(applet, scope, alerts);
    if (m_enabled) {
        for (const auto &event : events)
            send(applet, event, demo, false);
    }
}

void Notifications::forget(const QObject *applet)
{
    m_history.forget(applet);
}

void Notifications::test(QObject *applet)
{
    send(applet, {}, false, true);
}

void Notifications::send(QObject *applet, const QVariantMap &event, bool demo, bool test)
{
    const auto kind = event.value(u"kind"_s).toString();
    const bool connection = kind == u"connection";
    auto *notification = new KNotification(test ? u"test"_s : connection ? u"connection"_s : u"quota"_s,
                                            KNotification::CloseOnTimeout, applet);
    notification->setComponentName(u"elfvision"_s);
    notification->setIconName(u"office-chart-line"_s);
    notification->setTitle(demo ? i18nd(domain, "Elfvision · Demo") : QStringLiteral("Elfvision"));
    // Keep notification content safe to show on the lock screen. Quotas and account names live in the widget.
    if (test)
        notification->setText(i18nd(domain, "Your Plasma notifications are working."));
    else if (connection)
        notification->setText(i18nd(domain, "An account needs attention. Open account settings for details."));
    else if (kind == u"summary")
        notification->setText(i18nd(domain, "More accounts reached quota thresholds."));
    else if (event.value(u"level"_s) == u"critical"_s)
        notification->setText(i18nd(domain, "A quota reached its critical threshold."));
    else
        notification->setText(i18nd(domain, "A quota is near its limit."));

    if (!test) {
        auto *action = notification->addDefaultAction(connection ? i18nd(domain, "Open account settings") : i18nd(domain, "Open quotas"));
        connect(action, &KNotificationAction::activated, applet, [applet, connection] {
            QMetaObject::invokeMethod(applet, connection ? "openAccountsRequested" : "openOverviewRequested");
        });
    }
    notification->sendEvent();
}
