#include "panelclient.h"

#include <QCoreApplication>
#include <QTimer>

#include <cstdio>

int main(int argc, char **argv)
{
    QCoreApplication app(argc, argv);
    const auto arguments = app.arguments();
    const auto scenario = arguments.value(1);
    const bool demo = scenario != QStringLiteral("live");
    PanelClient client;
    bool ready = false;
    bool lost = false;
    auto print = [](const char *state) { std::puts(state); std::fflush(stdout); };
    auto fail = [] { QCoreApplication::exit(1); };
    QTimer::singleShot(10000, &app, fail);
    QObject::connect(&client, &PanelClient::changed, &app, [&] {
        if (scenario == QStringLiteral("restart")) {
            if (client.state() == QStringLiteral("ready") && !client.connectors().isEmpty()) {
                if (lost) {
                    QCoreApplication::exit(0);
                } else if (!ready) {
                    ready = true;
                    print("READY");
                }
            } else if (ready && !lost && client.state() == QStringLiteral("service_absent")) {
                lost = true;
                print("LOST");
            }
            return;
        }
        if ((scenario == QStringLiteral("absent") && client.state() == QStringLiteral("service_absent")) ||
            (scenario == QStringLiteral("incompatible") && client.state() == QStringLiteral("ipc_incompatible"))) {
            QCoreApplication::exit(0);
            return;
        }
        if (client.state() == QStringLiteral("ready") && !client.connectors().isEmpty()
            && client.receipt().isEmpty()) {
            if (scenario == QStringLiteral("delayed") &&
                client.connectors().first().toMap().value(QStringLiteral("state")).toString() != QStringLiteral("ok"))
                return fail();
            client.refresh();
        }
        if (client.receipt() == QStringLiteral("accepted")
            || client.receipt() == QStringLiteral("grouped")
            || client.receipt() == QStringLiteral("limited"))
            QCoreApplication::exit(0);
    }, Qt::QueuedConnection);
    client.select(demo, arguments.value(2));
    return app.exec();
}
