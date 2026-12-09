#include "notificationhistory.h"

#include <QTest>

using namespace Qt::StringLiterals;

namespace
{
QVariantMap alert(const QString &at)
{
    return {{u"kind"_s, u"threshold"_s}, {u"connector"_s, u"sample"_s},
        {u"level"_s, u"warning"_s}, {u"at"_s, at}};
}
}

class NotificationHistoryTest : public QObject
{
    Q_OBJECT

private Q_SLOTS:
    void baselineAndOneDeliveryAcrossWidgets()
    {
        NotificationHistory history;
        const auto old = alert(u"2026-12-08T12:00:00Z"_s);
        const auto next = alert(u"2026-12-08T12:01:00Z"_s);
        const auto following = alert(u"2026-12-08T12:02:00Z"_s);
        QObject a;
        QObject b;
        const auto live = u"live:one"_s;
        QVERIFY(history.observe(&a, live, {old}).isEmpty());
        // A second widget can connect before the first has received the same new reading.
        QVERIFY(history.observe(&b, live, {old, next}).isEmpty());
        QCOMPARE(history.observe(&a, live, {old, next}), QList<QVariantMap>{next});
        QVERIFY(history.observe(&b, live, {old, next}).isEmpty());
        QCOMPARE(history.observe(&b, live, {next, following}), QList<QVariantMap>{following});
        history.forget(&a);
        history.forget(&b);
        QVERIFY(history.observe(&a, live, {following}).isEmpty());
    }

    void ignoresMalformedAndKeepsScopesIndependent()
    {
        NotificationHistory history;
        QObject a;
        QObject b;
        auto item = alert(u"2026-12-08T12:00:00Z"_s);
        const auto demo = u"demo"_s;
        const auto live = u"live:one"_s;
        QVERIFY(history.observe(&a, live, {}).isEmpty());
        QVERIFY(history.observe(&b, demo, {}).isEmpty());
        auto invalid = item;
        invalid[u"kind"_s] = u"arbitrary"_s;
        QVERIFY(history.observe(&a, live, {invalid}).isEmpty());
        QCOMPARE(history.observe(&a, live, {item}), QList<QVariantMap>{item});
        QCOMPARE(history.observe(&b, demo, {item}), QList<QVariantMap>{item});
    }
};

QTEST_GUILESS_MAIN(NotificationHistoryTest)
#include "kdeNotificationHistory.moc"
