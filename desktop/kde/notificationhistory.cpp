#include "notificationhistory.h"

#include <QDateTime>

using namespace Qt::StringLiterals;

namespace
{
QString eventKey(const QVariantMap &event)
{
    const auto kind = event.value(u"kind"_s).toString();
    const auto connector = event.value(u"connector"_s).toString();
    const auto level = event.value(u"level"_s).toString();
    const auto at = event.value(u"at"_s).toString();
    if (kind != u"threshold" && kind != u"connection" && kind != u"summary")
        return {};
    if (kind == u"threshold" && level != u"warning" && level != u"critical")
        return {};
    if ((kind != u"summary" && connector.isEmpty()) || connector.size() > 128
        || connector.contains(u'\x1f') || level.size() > 8 || level.contains(u'\x1f')
        || !QDateTime::fromString(at, Qt::ISODateWithMs).isValid())
        return {};
    return kind + u'\x1f' + connector + u'\x1f' + level + u'\x1f' + at;
}
}

QList<QVariantMap> NotificationHistory::observe(const QObject *observer, const QString &scope, const QVariantList &events)
{
    const bool joining = m_scopes.value(observer) != scope;
    if (joining) {
        forget(observer);
        if (scope.isEmpty())
            return {};
        m_scopes.insert(observer, scope);
        if (++m_streams[scope].observers > 1)
            return {};
    }
    if (scope.isEmpty())
        return {};

    auto &stream = m_streams[scope];
    QList<QVariantMap> unseen;
    for (const auto &value : events) {
        const auto event = value.toMap();
        const auto key = eventKey(event);
        if (key.isEmpty() || stream.seen.contains(key))
            continue;
        stream.seen.insert(key);
        stream.recent.append(key);
        if (!joining)
            unseen.append(event);
    }
    while (stream.recent.size() > 256)
        stream.seen.remove(stream.recent.takeFirst());
    return unseen;
}

void NotificationHistory::forget(const QObject *observer)
{
    const auto scope = m_scopes.take(observer);
    const auto stream = m_streams.find(scope);
    if (stream != m_streams.end() && --stream->observers == 0)
        m_streams.erase(stream);
}
