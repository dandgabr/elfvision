#include <KPackage/Package>
#include <KPackage/PackageLoader>
#include <Plasma/Applet>
#include <Plasma/Containment>
#include <Plasma/Corona>
#include <PlasmaQuick/AppletQuickItem>
#include <PlasmaQuick/ConfigView>

#include <QAccessible>
#include <QJSValue>
#include <QQuickItem>
#include <QQuickWindow>
#include <QTest>

#include <functional>

using namespace Qt::StringLiterals;

namespace
{
class TestCorona : public Plasma::Corona
{
public:
    QRect screenGeometry(uint) const override { return {0, 0, 1280, 1024}; }
};

QQuickItem *findItem(QQuickItem *root, const std::function<bool(QQuickItem *)> &matches)
{
    if (!root || !root->isVisible())
        return nullptr;
    if (matches(root))
        return root;
    for (auto *child : root->childItems()) {
        if (auto *found = findItem(child, matches))
            return found;
    }
    return nullptr;
}

QQuickItem *textItem(QQuickItem *root, const QString &text)
{
    return findItem(root, [&](auto *item) { return item->property("text").toString() == text; });
}

QQuickItem *namedItem(QQuickItem *root, const QString &name)
{
    return findItem(root, [&](auto *item) {
        auto *accessible = QAccessible::queryAccessibleInterface(item);
        return accessible && accessible->text(QAccessible::Name) == name;
    });
}

QQuickItem *choiceItem(QQuickItem *root, const QString &choice)
{
    return findItem(root, [&](QQuickItem *item) {
        return item->property("choices").value<QJSValue>().toVariant().toStringList().contains(choice);
    });
}

QQuickItem *accountRow(QQuickItem *root, const QString &id)
{
    return findItem(root, [&](auto *item) {
        return item->property("modelData").toMap().value(u"id"_s).toString() == id;
    });
}

void press(QQuickItem *control, Qt::Key key = Qt::Key_Space)
{
    QVERIFY(control);
    QVERIFY(control->isEnabled());
    control->forceActiveFocus();
    QVERIFY(control->hasActiveFocus());
    QTest::keyClick(control->window(), key);
}

void click(QQuickItem *control)
{
    QVERIFY(control);
    QVERIFY(control->isEnabled());
    QTest::mouseClick(control->window(), Qt::LeftButton, Qt::NoModifier,
        control->mapToScene({control->width() / 2, control->height() / 2}).toPoint());
}

QVariantMap configuration(QQuickItem *page)
{
    auto *client = page->property("client").value<QObject *>();
    if (!client || client->property("busy").toBool())
        return {};
    return client->property("configuration").toMap();
}

QVariantList demoAccounts(QQuickItem *page)
{
    return configuration(page).value(u"demo"_s).toMap().value(u"connectors"_s).toList();
}

QVariantMap newAccount(QQuickItem *page, const QVariantList &original)
{
    for (const auto &entry : demoAccounts(page)) {
        if (!original.contains(entry))
            return entry.toMap();
    }
    return {};
}

QVariantMap sessionRule(QQuickItem *page)
{
    return configuration(page).value(u"alertRules"_s).toMap().value(u"thresholds"_s).toMap()
        .value(u"session"_s).toMap();
}
}

class ConfigRuntime : public QObject
{
    Q_OBJECT

private Q_SLOTS:
    void configureApplet()
    {
        TestCorona corona;
        const auto containmentId = u"org.kde.desktopcontainment"_s;
        auto *packages = KPackage::PackageLoader::self();
        const auto shell = packages->loadPackage(u"Plasma/Shell"_s, u"org.kde.plasma.desktop"_s);
        const auto desktop = packages->loadPackage(u"Plasma/Applet"_s, containmentId);
        if (!shell.isValid() || !desktop.isValid())
            QSKIP("Elfvision test requires the Plasma desktop shell and containment");
        corona.setKPackage(shell);
        auto *containment = corona.createContainment(containmentId);
        QVERIFY(containment);
        auto *applet = containment->createApplet(u"io.github.dandgabr.elfvision"_s);
        QVERIFY(applet);
        QCOMPARE(applet->pluginMetaData().pluginId(), u"io.github.dandgabr.elfvision"_s);

        PlasmaQuick::ConfigView view(applet);
        view.init();
        view.resize(950, 900);
        view.show();
        QVERIFY(QTest::qWaitForWindowExposed(&view));
        QTRY_VERIFY(view.title().contains(u"Elfvision"_s));
        QQuickItem *page = nullptr;
        QTRY_VERIFY((page = findItem(view.rootObject(), [](auto *item) {
            return item->metaObject()->indexOfProperty("cfg_profile") >= 0;
        })));
        QTRY_VERIFY(page->property("ready").toBool());
        QVERIFY(textItem(page, u"Accounts"_s));
        QCOMPARE(configuration(page).value(u"profile"_s).toString(), QString());
        auto *overlayRoot = view.contentItem();
        press(textItem(page, u"Import GNOME profile"_s));
        QQuickItem *importPrompt = nullptr;
        QTRY_VERIFY((importPrompt = textItem(overlayRoot,
            u"Import settings from the existing GNOME profile into a new local profile?"_s)));
        click(textItem(importPrompt->parentItem(), u"OK"_s));
        QTRY_VERIFY(!configuration(page).value(u"profile"_s).toString().isEmpty());
        QCOMPARE(configuration(page).value(u"connectors"_s).toList().size(), 0);
        QVERIFY(textItem(page, u"Imported 0 Live accounts."_s));

        // Starting and stopping Live selects the widget source only after the service succeeds.
        press(textItem(page, u"Start Live monitor"_s));
        QTRY_COMPARE(configuration(page).value(u"mode"_s).toString(), u"live"_s);
        QTRY_COMPARE(page->property("cfg_demo").toBool(), false);
        press(textItem(page, u"Stop Live monitor"_s));
        QTRY_VERIFY(!configuration(page).isEmpty() && configuration(page).value(u"mode"_s).isNull());
        QVERIFY(!page->property("cfg_demo").toBool());

        // Demo edits leave Live accounts empty.
        QVERIFY(!choiceItem(page, u"steady"_s));
        press(textItem(page, u"Demo settings"_s));
        QTRY_VERIFY(choiceItem(page, u"steady"_s));
        const auto original = demoAccounts(page);
        auto *provider = namedItem(page, u"Demo provider"_s);
        QVERIFY(provider);
        const auto providerId = provider->property("currentValue").toString();
        QVERIFY(!providerId.isEmpty());
        press(textItem(page, u"Add Demo account"_s));
        QTRY_COMPARE(demoAccounts(page).size(), original.size() + 1);
        QCOMPARE(newAccount(page, original).value(u"providerId"_s).toString(), providerId);
        const auto accountId = newAccount(page, original).value(u"id"_s).toString();
        QVERIFY(!accountId.isEmpty());
        QCOMPARE(configuration(page).value(u"connectors"_s).toList().size(), 0);
        QQuickItem *row = nullptr;
        QTRY_VERIFY((row = accountRow(page, accountId)));
        press(namedItem(row, u"Account actions"_s));
        QTRY_VERIFY(textItem(overlayRoot, u"Rename"_s));
        press(textItem(overlayRoot, u"Rename"_s), Qt::Key_Return);
        QQuickItem *name = nullptr;
        QTRY_VERIFY((name = namedItem(overlayRoot, u"Account name"_s)));
        name->forceActiveFocus();
        QTest::keyClick(&view, Qt::Key_A, Qt::ControlModifier);
        QTest::keySequence(&view, QKeySequence(u"L, A, B"_s));
        QTest::keyClick(&view, Qt::Key_Return);
        QTRY_COMPARE(newAccount(page, original).value(u"label"_s).toString(), u"lab"_s);
        QCOMPARE(newAccount(page, original).value(u"id"_s).toString(), accountId);
        QTRY_VERIFY((row = accountRow(page, accountId)));
        QVERIFY(textItem(row, u"lab"_s));
        QVERIFY(textItem(row, u"Disabled"_s));
        press(namedItem(row, u"Account actions"_s));
        QTRY_VERIFY(textItem(overlayRoot, u"Enable"_s));
        press(textItem(overlayRoot, u"Enable"_s), Qt::Key_Return);
        QTRY_VERIFY(configuration(page).value(u"demo"_s).toMap().value(u"connected"_s).toList().contains(accountId));
        press(textItem(page, u"Start Demo monitor"_s));
        QTRY_COMPARE(configuration(page).value(u"mode"_s).toString(), u"demo"_s);
        QTRY_COMPARE(page->property("cfg_demo").toBool(), true);
        {
            auto *visual = PlasmaQuick::AppletQuickItem::itemForApplet(applet);
            QVERIFY(visual);
            auto *oldParent = visual->parentItem();
            QQuickWindow overviewWindow;
            overviewWindow.resize(385, 535);
            visual->setParentItem(overviewWindow.contentItem());
            visual->setSize(overviewWindow.size());
            visual->setExpanded(true);
            overviewWindow.show();
            QVERIFY(QTest::qWaitForWindowExposed(&overviewWindow));
            QQuickItem *overview = nullptr;
            QTRY_VERIFY((overview = visual->fullRepresentationItem()));
            QCOMPARE(overview->objectName(), u"elfvisionOverview"_s);
            QTRY_VERIFY(textItem(overview, u"Demo data"_s));
            QTRY_COMPARE(visual->property("connectionState").toString(), u"ready"_s);
            QTRY_VERIFY(!visual->property("rows").value<QJSValue>().toVariant().toList().isEmpty());
            QTRY_VERIFY(textItem(overview, u"lab"_s));
            QTRY_VERIFY(findItem(overview, [](QQuickItem *item) {
                const auto metrics = item->property("orderedMetrics").value<QJSValue>().toVariant().toList();
                return metrics.size() >= 2 && metrics[0].toMap().value(u"window"_s).toString() == u"session"_s
                    && metrics[1].toMap().value(u"window"_s).toString() == u"week"_s;
            }));
            QQuickItem *disclosure = nullptr;
            QTRY_VERIFY((disclosure = findItem(overview, [](auto *item) {
                return item->objectName() == u"elfvisionQuotaDisclosure"_s && item->property("checkable").toBool();
            })));
            QVERIFY(!disclosure->property("checked").toBool());
            press(disclosure);
            QVERIFY(disclosure->property("checked").toBool());
            press(disclosure);
            QVERIFY(!disclosure->property("checked").toBool());
            visual->setParentItem(oldParent);
            overviewWindow.hide();
        }
        press(textItem(page, u"Stop Demo monitor"_s));
        QTRY_VERIFY(!configuration(page).isEmpty() && configuration(page).value(u"mode"_s).isNull());
        QVERIFY(page->property("cfg_demo").toBool());

        // Selecting a read-only source while stopped records a preference without checking credentials.
        press(textItem(page, u"Demo settings"_s));
        auto *liveProvider = namedItem(page, u"Provider"_s);
        press(liveProvider, Qt::Key_Home);
        press(liveProvider, Qt::Key_Down);
        QCOMPARE(liveProvider->property("currentValue").toString(), u"codex"_s);
        press(textItem(page, u"Add account"_s));
        QTRY_COMPARE(configuration(page).value(u"connectors"_s).toList().size(), 1);
        const auto liveId = configuration(page).value(u"connectors"_s).toList().first().toMap().value(u"id"_s).toString();
        QTRY_VERIFY((row = accountRow(page, liveId)));
        QVERIFY(textItem(row, u"Connect"_s));
        QVERIFY(textItem(row, u"Credential needed"_s));
        press(namedItem(row, u"Account actions"_s));
        QTRY_VERIFY(textItem(overlayRoot, u"Use read-only tool credential"_s));
        press(textItem(overlayRoot, u"Use read-only tool credential"_s), Qt::Key_Return);
        QQuickItem *sourcePrompt = nullptr;
        QTRY_VERIFY((sourcePrompt = findItem(overlayRoot, [](auto *item) {
            return item->property("text").toString().startsWith(u"Use the read-only credential from Codex?"_s);
        })));
        click(textItem(sourcePrompt->parentItem(), u"OK"_s));
        QTRY_VERIFY(textItem(page, u"Read-only tool credential selected"_s));
        QTRY_VERIFY(page->property("editable").toBool());
        QCOMPARE(configuration(page).value(u"mode"_s).toString(), QString());
        QVERIFY(page->property("cfg_demo").toBool());

        // Publication and a single threshold edit round-trip through the service.
        click(textItem(page, u"Alerts"_s));
        QQuickItem *publication = nullptr;
        QTRY_VERIFY((publication = textItem(page, u"Publish monitor alerts"_s)));
        QCOMPARE(publication->property("checked").toBool(), true);
        press(publication);
        QTRY_COMPARE(configuration(page).value(u"terminalAlerts"_s), QVariant(false));
        QCOMPARE(publication->property("checked").toBool(), false);
        QQuickItem *session = nullptr;
        QTRY_VERIFY((session = findItem(page, [](auto *item) {
            return item->property("modelData").toMap().value(u"type"_s).toString() == u"session"_s;
        })));
        QVERIFY(!namedItem(session, u"Warning threshold"_s));
        QVERIFY(textItem(session, u"Critical at 95%"_s));
        press(textItem(session, u"Session"_s));
        auto *warning = namedItem(session, u"Warning threshold"_s);
        QVERIFY(warning);
        QVERIFY(!warning->isEnabled());
        press(textItem(session, u"Warning (%)"_s));
        QTRY_COMPARE(sessionRule(page).value(u"warningEnabled"_s), QVariant(true));
        QVERIFY(warning->isEnabled());
        QCOMPARE(warning->property("to").toInt(), sessionRule(page).value(u"percent"_s).toInt() - 1);
        const auto previousWarning = sessionRule(page).value(u"warningPercent"_s).toInt();
        press(warning, Qt::Key_Down);
        QTRY_COMPARE(sessionRule(page).value(u"warningPercent"_s).toInt(), previousWarning - 1);
        QCOMPARE(warning->property("value").toInt(), previousWarning - 1);
        press(textItem(session, u"Session"_s));
        QVERIFY(!namedItem(session, u"Warning threshold"_s));
        QVERIFY(textItem(session, u"Warning at 79% · Critical at 95%"_s));

        // Updating both appearance selectors preserves the previously saved field.
        click(textItem(page, u"Appearance"_s));
        QQuickItem *scheme = nullptr;
        QTRY_VERIFY((scheme = choiceItem(page, u"dark"_s)));
        QCOMPARE(scheme->property("currentText").toString(), u"System"_s);
        press(scheme, Qt::Key_End);
        QTRY_COMPARE(configuration(page).value(u"appearance"_s).toMap().value(u"colorScheme"_s).toString(), u"dark"_s);
        QCOMPARE(scheme->property("currentText").toString(), u"Dark"_s);
        auto *clock = choiceItem(page, u"24h"_s);
        QVERIFY(clock);
        QCOMPARE(clock->property("currentText").toString(), u"System"_s);
        press(clock, Qt::Key_End);
        QTRY_COMPARE(configuration(page).value(u"appearance"_s).toMap().value(u"clockFormat"_s).toString(), u"24h"_s);
        QCOMPARE(clock->property("currentText").toString(), u"24-hour"_s);
        QCOMPARE(configuration(page).value(u"appearance"_s).toMap().value(u"colorScheme"_s).toString(), u"dark"_s);
    }
};

QTEST_MAIN(ConfigRuntime)
#include "kdeConfigRuntime.moc"
