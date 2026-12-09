#include "panelclient.h"
#include "configclient.h"
#include "notifications.h"
#include "themeCatalog.h"

#include <KPluginFactory>
#include <Plasma/Applet>
#include <QDesktopServices>
#include <QUrl>

class ElfvisionApplet final : public Plasma::Applet
{
    Q_OBJECT
    Q_PROPERTY(PanelClient *client READ client CONSTANT)
    Q_PROPERTY(ConfigClient *preferences READ preferences CONSTANT)
    Q_PROPERTY(ThemeCatalog *themeCatalog READ themeCatalog CONSTANT)
    Q_PROPERTY(bool desktopNotifications READ desktopNotifications WRITE setDesktopNotifications NOTIFY desktopNotificationsChanged)
    Q_PROPERTY(QString version READ version CONSTANT)

public:
    ElfvisionApplet(QObject *parent, const KPluginMetaData &data, const QVariantList &args)
        : Plasma::Applet(parent, data, args), m_client(this), m_preferences(this), m_themeCatalog(this)
    {
        connect(&Notifications::instance(), &Notifications::enabledChanged, this, &ElfvisionApplet::desktopNotificationsChanged);
    }

    ~ElfvisionApplet() override { Notifications::instance().forget(this); }
    PanelClient *client() { return &m_client; }
    ConfigClient *preferences() { return &m_preferences; }
    ThemeCatalog *themeCatalog() { return &m_themeCatalog; }
    QString version() const { return pluginMetaData().version(); }
    bool desktopNotifications() const { return Notifications::instance().enabled(); }
    void setDesktopNotifications(bool enabled) { Notifications::instance().setEnabled(enabled); }

    Q_INVOKABLE ConfigClient *configClient(QObject *page)
    {
        return new ConfigClient(page);
    }

    Q_INVOKABLE void observeAlerts(const QString &profile, bool demo, const QVariantList &alerts)
    {
        Notifications::instance().observe(this, profile, demo, alerts);
    }

    Q_INVOKABLE void suspendAlerts() { Notifications::instance().forget(this); }
    Q_INVOKABLE void testNotification() { Notifications::instance().test(this); }

    Q_INVOKABLE bool openDiagnostics()
    {
        return QDesktopServices::openUrl(QUrl(QStringLiteral("https://github.com/dandgabr/elfvision/blob/main/docs/logging.md")));
    }

Q_SIGNALS:
    void desktopNotificationsChanged();
    void openOverviewRequested();
    void openAccountsRequested();

private:
    PanelClient m_client;
    ConfigClient m_preferences;
    ThemeCatalog m_themeCatalog;
};

K_PLUGIN_CLASS_WITH_JSON(ElfvisionApplet, "metadata.json")

#include "applet.moc"
