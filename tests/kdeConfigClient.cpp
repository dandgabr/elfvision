#include "configclient.h"

#include <QCoreApplication>
#include <QFileInfo>
#include <QTimer>

#include <algorithm>
#include <cstdio>

int main(int argc, char **argv)
{
    QCoreApplication app(argc, argv);
    ConfigClient client;
    const auto scenario = app.arguments().value(1);
    int step = 0;
    QTimer lateBegin;
    QTimer::singleShot(8000, &app, [&] {
        std::fprintf(stderr, "Preferences timed out in scenario %s, step %d, state %s, error %s\n",
                     qPrintable(scenario), step, qPrintable(client.state()), qPrintable(client.error()));
        app.exit(1);
    });
    QObject::connect(&lateBegin, &QTimer::timeout, &app, [&] {
        const auto path = qEnvironmentVariable("XDG_RUNTIME_DIR");
        if (QFileInfo::exists(path + QStringLiteral("/late-sender-lost")))
            app.quit();
        else if (QFileInfo::exists(path + QStringLiteral("/late-sender-ready")))
            client.close();
    });
    QObject::connect(&client, &ConfigClient::changed, &app, [&] {
        using namespace Qt::StringLiterals;
        if (scenario == u"absent"_s || scenario == u"launch"_s) {
            if (client.state() == u"service_absent"_s) {
                if (scenario == u"launch"_s)
                    client.launch();
                app.quit();
            }
            return;
        }
        if (client.state() != u"ready"_s)
            return;
        const auto profile = client.configuration().value(u"profile"_s).toString();
        if (scenario == u"real"_s) {
            if (client.busy())
                return;
            const auto config = client.configuration();
            if (step == 0 && profile.isEmpty()) {
                ++step;
                client.apply({{u"action"_s, u"create"_s}});
            } else if (step == 1 && !profile.isEmpty()) {
                ++step;
                client.apply({{u"action"_s, u"add"_s}, {u"mode"_s, u"demo"_s}, {u"provider"_s, u"codex"_s},
                              {u"label"_s, u"KDE test account"_s}});
            } else if (step == 2) {
                const auto demo = config.value(u"demo"_s).toMap();
                const auto connectors = demo.value(u"connectors"_s).toList();
                const auto found = std::find_if(connectors.cbegin(), connectors.cend(), [](const QVariant &row) {
                    return row.toMap().value(u"label"_s).toString() == u"KDE test account"_s
                        && row.toMap().value(u"providerId"_s).toString() == u"codex"_s
                        && !row.toMap().value(u"id"_s).toString().isEmpty();
                });
                if (found == connectors.cend())
                    return;
                ++step;
                client.apply({{u"action"_s, u"resume"_s}, {u"mode"_s, u"demo"_s},
                              {u"connector"_s, found->toMap().value(u"id"_s)}});
            } else if (step == 3 && !config.value(u"demo"_s).toMap().value(u"connected"_s).toList().isEmpty()) {
                ++step;
                client.apply({{u"action"_s, u"monitor"_s}, {u"mode"_s, u"demo"_s}});
            } else if (step == 4 && config.value(u"mode"_s).toString() == u"demo"_s) {
                ++step;
                client.apply({{u"action"_s, u"monitor"_s}, {u"mode"_s, QVariant()}});
            } else if (step == 5 && config.value(u"mode"_s).isNull()) {
                app.quit();
            }
            return;
        }
        if (scenario == u"late-begin"_s) {
            if (step == 0 && !client.busy()) {
                ++step;
                client.begin({{u"action"_s, u"late"_s}});
                lateBegin.start(20);
            }
            return;
        }
        const auto op = client.operation();
        const auto state = op.value(u"state"_s).toString();
        if (profile != u"12345678-1234-1234-1234-123456789abc"_s)
            return app.exit(2);
        if (step == 0) {
            ++step;
            client.apply({{u"action"_s, u"rename"_s}, {u"label"_s, u"Changed"_s}});
        } else if (step == 1 && !client.busy() && client.configuration().value(u"revision"_s).toInt() == 8) {
            ++step;
            client.apply({{u"action"_s, u"remove-all"_s}, {u"revision"_s, 7}, {u"confirm"_s, true}});
        } else if (step == 2 && !client.busy() && client.error() == u"stale_revision"_s) {
            ++step;
            client.begin({{u"action"_s, u"key"_s}});
        } else if (step == 3 && state == u"input"_s) {
            ++step;
            client.submit(QString(8192, u'x'));
        } else if (step == 4 && !client.busy() && state == u"succeeded"_s) {
            ++step;
            client.begin({{u"action"_s, u"key"_s}});
        } else if (step == 5 && state == u"input"_s) {
            client.close();
            app.quit();
        }
    }, Qt::QueuedConnection);
    client.open();
    return app.exec();
}
