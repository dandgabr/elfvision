#pragma once

#include <QDBusConnection>
#include <QDBusMessage>
#include <QObject>
#include <QTimer>
#include <QVariantMap>

#include <functional>
#include <optional>

class QDBusServiceWatcher;

class ConfigClient final : public QObject
{
    Q_OBJECT
    Q_PROPERTY(QString state READ state NOTIFY changed)
    Q_PROPERTY(QString error READ error NOTIFY changed)
    Q_PROPERTY(QVariantMap configuration READ configuration NOTIFY changed)
    Q_PROPERTY(QVariantMap operation READ operation NOTIFY changed)
    Q_PROPERTY(bool busy READ busy NOTIFY changed)

public:
    explicit ConfigClient(QObject *parent = nullptr);
    ~ConfigClient() override;

    QString state() const { return m_state; }
    QString error() const { return m_error; }
    QVariantMap configuration() const { return m_configuration; }
    QVariantMap operation() const { return m_operation; }
    bool busy() const { return m_mutating || m_reading || activeOperation(); }

    Q_INVOKABLE void open();
    Q_INVOKABLE void close();
    Q_INVOKABLE void launch();
    Q_INVOKABLE void apply(const QVariantMap &request);
    Q_INVOKABLE void begin(const QVariantMap &request);
    Q_INVOKABLE void submit(const QString &value);
    Q_INVOKABLE void cancel();
    Q_INVOKABLE void authorize();

signals:
    void changed();
    void ownerChanged();

private slots:
    void configurationChanged(const QString &payload, const QDBusMessage &message);

private:
    bool activeOperation() const;
    void connectBus();
    void disconnectBus();
    void setOwner(const QString &owner);
    void refresh();
    void poll();
    void mutate(const QString &method, QVariantList args, bool operation);
    void request(const QString &method, QVariantMap data, bool operation);
    QDBusMessage message(const QString &method, const QVariantList &args) const;
    void call(QDBusMessage request, std::function<void(const QDBusMessage &)> done);
    bool readConfiguration(const QVariantMap &data);
    void receiveOperation(const QVariantMap &data);

    std::optional<QDBusConnection> m_bus;
    QDBusServiceWatcher *m_watcher = nullptr;
    QTimer m_health;
    QTimer m_poll;
    QString m_connectionName;
    QString m_owner;
    QString m_state;
    QString m_error;
    QString m_authorizationHost;
    QVariantMap m_configuration;
    QVariantMap m_operation;
    quint64 m_generation = 0;
    quint64 m_operationGeneration = 0;
    bool m_open = false;
    bool m_compatible = false;
    bool m_reading = false;
    bool m_refreshPending = false;
    bool m_mutating = false;
    bool m_polling = false;
};
