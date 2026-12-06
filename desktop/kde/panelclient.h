#pragma once

#include <QDBusConnection>
#include <QDBusMessage>
#include <QObject>
#include <QTimer>
#include <QVariantList>

#include <functional>
#include <optional>

class QDBusServiceWatcher;

class PanelClient : public QObject
{
    Q_OBJECT
    Q_PROPERTY(QString state READ state NOTIFY changed)
    Q_PROPERTY(QString receipt READ receipt NOTIFY changed)
    Q_PROPERTY(QVariantList connectors READ connectors NOTIFY changed)
    Q_PROPERTY(QVariantList alerts READ alerts NOTIFY changed)

public:
    explicit PanelClient(QObject *parent = nullptr);
    ~PanelClient() override;

    QString state() const { return m_state; }
    QString receipt() const { return m_receipt; }
    QVariantList connectors() const { return m_connectors; }
    QVariantList alerts() const { return m_alerts; }

    Q_INVOKABLE void select(bool demo, const QString &profile);
    Q_INVOKABLE void refresh();

signals:
    void changed();

private slots:
    void announce(quint32 revision, const QDBusMessage &message);
    void disconnected();

private:
    void connectBus();
    void closeBus();
    void setOwner(const QString &owner);
    void synchronize();
    void call(QDBusMessage message, std::function<void(const QDBusMessage &)> done, bool reading = false);
    void setState(const QString &state);

    std::optional<QDBusConnection> m_bus;
    QDBusServiceWatcher *m_watcher = nullptr;
    QTimer m_retry;
    QTimer m_health;
    QString m_connectionName;
    QString m_name;
    QString m_profile;
    QString m_mode;
    QString m_owner;
    QString m_state;
    QString m_receipt;
    QVariantList m_connectors;
    QVariantList m_alerts;
    quint64 m_generation = 0;
    quint64 m_readSerial = 0;
    quint32 m_requested = 0;
    qint64 m_revision = -1;
    bool m_reading = false;
    bool m_compatible = false;
    bool m_refreshing = false;
};
