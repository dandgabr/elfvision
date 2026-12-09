#pragma once

#include <QHash>
#include <QSet>
#include <QVariantList>
#include <QVariantMap>

class QObject;

class NotificationHistory
{
public:
    QList<QVariantMap> observe(const QObject *observer, const QString &scope, const QVariantList &events);
    void forget(const QObject *observer);

private:
    struct Stream {
        int observers = 0;
        QList<QString> recent;
        QSet<QString> seen;
    };

    QHash<const QObject *, QString> m_scopes;
    QHash<QString, Stream> m_streams;
};
