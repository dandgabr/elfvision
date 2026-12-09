#pragma once

#include "notificationhistory.h"

#include <QObject>

class Notifications : public QObject
{
    Q_OBJECT

public:
    static Notifications &instance();
    bool enabled() const { return m_enabled; }
    void setEnabled(bool enabled);
    void observe(QObject *applet, const QString &profile, bool demo, const QVariantList &alerts);
    void forget(const QObject *applet);
    void test(QObject *applet);

Q_SIGNALS:
    void enabledChanged();

private:
    Notifications();
    void send(QObject *applet, const QVariantMap &alert, bool demo, bool test);

    NotificationHistory m_history;
    bool m_enabled = false;
};
