#include "panelclient.h"

#include <KPluginFactory>
#include <Plasma/Applet>

class ElfvisionApplet final : public Plasma::Applet
{
    Q_OBJECT
    Q_PROPERTY(PanelClient *client READ client CONSTANT)

public:
    ElfvisionApplet(QObject *parent, const KPluginMetaData &data, const QVariantList &args)
        : Plasma::Applet(parent, data, args), m_client(this)
    {
    }

    PanelClient *client() { return &m_client; }

private:
    PanelClient m_client;
};

K_PLUGIN_CLASS_WITH_JSON(ElfvisionApplet, "metadata.json")

#include "applet.moc"
