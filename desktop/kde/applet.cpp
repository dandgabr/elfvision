#include "panelclient.h"
#include "configclient.h"

#include <KPluginFactory>
#include <Plasma/Applet>

class ElfvisionApplet final : public Plasma::Applet
{
    Q_OBJECT
    Q_PROPERTY(PanelClient *client READ client CONSTANT)
    Q_PROPERTY(ConfigClient *preferences READ preferences CONSTANT)

public:
    ElfvisionApplet(QObject *parent, const KPluginMetaData &data, const QVariantList &args)
        : Plasma::Applet(parent, data, args), m_client(this), m_preferences(this)
    {
    }

    PanelClient *client() { return &m_client; }
    ConfigClient *preferences() { return &m_preferences; }

    Q_INVOKABLE ConfigClient *configClient(QObject *page)
    {
        return new ConfigClient(page);
    }

private:
    PanelClient m_client;
    ConfigClient m_preferences;
};

K_PLUGIN_CLASS_WITH_JSON(ElfvisionApplet, "metadata.json")

#include "applet.moc"
