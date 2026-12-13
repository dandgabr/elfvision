#include <KPackage/Package>
#include <KPackage/PackageLoader>
#include <Plasma/Applet>
#include <Plasma/Containment>
#include <Plasma/Corona>
#include <PlasmaQuick/AppletQuickItem>
#include <PlasmaQuick/ConfigView>

#include <QAccessible>
#include <QAction>
#include <QColor>
#include <QDir>
#include <QFile>
#include <QImage>
#include <QJsonDocument>
#include <QJsonObject>
#include <QJSValue>
#include <QQmlProperty>
#include <QQuickItem>
#include <QQuickItemGrabResult>
#include <QQuickWindow>
#include <QTest>

#include <functional>
#include <algorithm>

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

QQuickItem *objectItem(QQuickItem *root, const QString &name)
{
    return findItem(root, [&](auto *item) { return item->objectName() == name; });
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
    QVERIFY2(control->isEnabled(), qPrintable(control->property("text").toString()));
    QTest::mouseClick(control->window(), Qt::LeftButton, Qt::NoModifier,
        control->mapToScene({control->width() / 2, control->height() / 2}).toPoint());
}

void captureSettings(QQuickWindow &window, const QString &name, bool narrow = false)
{
    const auto directory = qEnvironmentVariable("ELFVISION_KDE_CAPTURE_DIR");
    if (directory.isEmpty())
        return;
    QVERIFY(QDir().mkpath(directory));
    const auto original = window.size();
    if (narrow)
        window.resize(610, 680);
    QTest::qWait(120);
    const auto image = window.grabWindow();
    window.resize(original);
    QVERIFY(!image.isNull());
    QVERIFY(image.save(QDir(directory).filePath(name + u".png"_s)));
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
        if (qEnvironmentVariableIsSet("ELFVISION_KDE_THEME_INVENTORY")) {
            QQuickItem *category = nullptr;
            QTRY_VERIFY((category = textItem(view.rootObject(), u"Appearance"_s)));
            click(category);
            QQuickItem *appearance = nullptr;
            QTRY_VERIFY((appearance = objectItem(view.rootObject(), u"elfvisionAppearanceSettings"_s)));
            auto *catalog = appearance->property("themeCatalog").value<QObject *>();
            QVERIFY(catalog);
            QTRY_VERIFY(!catalog->property("entries").toList().isEmpty());
            const auto entries = catalog->property("entries").toList();
            QCOMPARE(entries.size(), 22);
            auto *surface = objectItem(appearance, u"elfvisionAppearancePreviewSurface"_s);
            QVERIFY(surface);
            auto *sampleCard = objectItem(appearance, u"elfvisionAppearancePreview"_s);
            QVERIFY(sampleCard);
            QVERIFY(appearance->setProperty("cfg_effects", u"full"_s));
            QVERIFY(surface->setProperty("animationDuration", 120));
            for (const auto &entry : entries) {
                const auto data = entry.toMap();
                const auto id = data.value(u"id"_s).toString();
                const auto effects = data.value(u"effects"_s).toMap();
                QVERIFY(appearance->setProperty("cfg_themeId", id));
                for (const auto &scheme : {u"light"_s, u"dark"_s}) {
                    QVERIFY(appearance->setProperty("previewScheme", scheme));
                    QTRY_COMPARE(surface->property("theme").value<QJSValue>().toVariant().toMap().value(u"id"_s).toString(), id);
                    QCOMPARE(surface->property("theme").value<QJSValue>().toVariant().toMap().value(u"variant"_s).toString(), scheme);
                    QTRY_COMPARE(surface->property("particles").toInt(), effects.value(u"particleCount"_s).toInt());
                    if (effects.value(u"motion"_s).toString() == u"leaves") {
                        QQuickItem *leaf = nullptr;
                        QTRY_VERIFY((leaf = objectItem(surface, u"elfvisionLeafSprite"_s)));
                        QTRY_COMPARE(leaf->property("status").toInt(), 1); // Image.Ready
                    }
                    captureSettings(view, id + u"-" + scheme);

                    // A contrast layer must never introduce straight seams at the reading gutters.
                    // Subtle keeps static decoration active while the sample is measured.
                    QVERIFY(appearance->setProperty("cfg_effects", u"subtle"_s));
                    QVERIFY(surface->setProperty("animationDuration", 0));
                    for (const auto &material : {u"opaque"_s, u"translucent"_s, u"decorative-glass"_s, u"frosted-glass"_s}) {
                        QVERIFY(appearance->setProperty("cfg_material", material == u"opaque" ? u"system"_s : material));
                        QVERIFY(appearance->setProperty("cfg_transparency", material != u"opaque"));
                        QTRY_COMPARE(surface->property("appliedMaterial").toString(), material);
                        const auto grab = surface->grabToImage();
                        QVERIFY(grab);
                        QTRY_VERIFY(!grab->image().isNull());
                        const auto image = grab->image();
                        const int gutter = qRound(sampleCard->x() * image.width() / surface->width());
                        QVERIFY(gutter > 0 && image.width() > gutter * 2);
                        for (const int edge : {gutter, image.width() - gutter}) {
                            QList<int> steps;
                            for (int y = image.height() / 4; y < image.height() * 3 / 4; ++y) {
                                const QColor left = image.pixelColor(edge - 1, y);
                                const QColor right = image.pixelColor(edge, y);
                                steps.append(std::max({qAbs(left.red() - right.red()), qAbs(left.green() - right.green()),
                                    qAbs(left.blue() - right.blue()), qAbs(left.alpha() - right.alpha())}));
                            }
                            std::sort(steps.begin(), steps.end());
                            const auto context = u"%1 %2 %3 gutter %4"_s.arg(id, scheme, material).arg(edge);
                            QVERIFY2(steps[steps.size() / 2] < 8, qPrintable(context));
                        }
                    }
                    QVERIFY(appearance->setProperty("cfg_material", u"system"_s));
                    QVERIFY(appearance->setProperty("cfg_transparency", true));
                    QVERIFY(appearance->setProperty("cfg_effects", u"full"_s));
                    QVERIFY(surface->setProperty("animationDuration", 120));
                }
            }
            return;
        }
        const auto expectedIndicator = qEnvironmentVariable("ELFVISION_KDE_LOCALE_EXPECTED");
        if (!expectedIndicator.isEmpty()) {
            QQuickItem *indicator = nullptr;
            QTRY_VERIFY((indicator = textItem(view.rootObject(), expectedIndicator)));
            click(indicator);
            QTRY_VERIFY(objectItem(view.rootObject(), u"elfvisionIndicatorSettings"_s));
            captureSettings(view, u"indicator-localized"_s);
            return;
        }
        QQuickItem *page = nullptr;
        QTRY_VERIFY((page = objectItem(view.rootObject(), u"elfvisionAccountsSettings"_s)));
        QTRY_VERIFY(page->property("ready").toBool());
        QVERIFY(textItem(view.rootObject(), u"Accounts"_s));
        QQuickItem *indicatorCategory = nullptr;
        QTRY_VERIFY((indicatorCategory = textItem(view.rootObject(), u"Indicator"_s)));
        click(indicatorCategory);
        QQuickItem *count = nullptr;
        QTRY_VERIFY((count = objectItem(view.rootObject(), u"elfvisionMaximumAccounts"_s)));
        QCOMPARE(count->property("value").toInt(), 3);
        captureSettings(view, u"indicator"_s);
        press(count, Qt::Key_Up);
        QCOMPARE(count->property("value").toInt(), 4);
        click(textItem(view.rootObject(), u"Accounts"_s));
        QQuickItem *discard = nullptr;
        QTRY_VERIFY((discard = textItem(view.contentItem(), u"Discard"_s)) && discard->isEnabled());
        click(discard);
        QTRY_VERIFY(objectItem(view.rootObject(), u"elfvisionAccountsSettings"_s));
        QTRY_VERIFY(!textItem(view.contentItem(), u"Discard"_s));
        click(textItem(view.rootObject(), u"Indicator"_s));
        QTRY_VERIFY((count = objectItem(view.rootObject(), u"elfvisionMaximumAccounts"_s)));
        QCOMPARE(count->property("value").toInt(), 3);
        press(count, Qt::Key_Up);
        click(textItem(view.rootObject(), u"Apply"_s));
        click(textItem(view.rootObject(), u"Accounts"_s));
        QTRY_VERIFY(objectItem(view.rootObject(), u"elfvisionAccountsSettings"_s));
        click(textItem(view.rootObject(), u"Indicator"_s));
        QTRY_VERIFY((count = objectItem(view.rootObject(), u"elfvisionMaximumAccounts"_s)));
        QCOMPARE(count->property("value").toInt(), 4);

        // The panel shortcut opens its own draft without opening the quota window.
        auto *visualApplet = PlasmaQuick::AppletQuickItem::itemForApplet(applet);
        QVERIFY(visualApplet);
        QAction *indicatorAction = nullptr;
        for (auto *action : applet->contextualActions()) {
            if (action->text() == u"Items in the panel…"_s)
                indicatorAction = action;
        }
        QVERIFY(indicatorAction);
        indicatorAction->trigger();
        QQuickWindow *editor = nullptr;
        const auto editorWindow = []() -> QQuickWindow * {
            for (auto *window : QGuiApplication::allWindows()) {
                if (window->isVisible() && window->title() == u"Items in the panel"_s)
                    return qobject_cast<QQuickWindow *>(window);
            }
            return nullptr;
        };
        QTRY_VERIFY((editor = editorWindow()));
        QVERIFY(!visualApplet->property("expanded").toBool());
        auto *editorCount = objectItem(editor->contentItem(), u"elfvisionMaximumAccounts"_s);
        QVERIFY(editorCount);
        QCOMPARE(editorCount->property("value").toInt(), 4);
        press(editorCount, Qt::Key_Up);
        QCOMPARE(editorCount->property("value").toInt(), 5);
        click(textItem(editor->contentItem(), u"OK"_s));
        QTRY_VERIFY(!editor->isVisible());
        auto *nativeIndicator = objectItem(view.rootObject(), u"elfvisionIndicatorSettings"_s);
        QVERIFY(nativeIndicator);
        QVERIFY(nativeIndicator->setProperty("cfg_barCompact", u"always"_s));
        click(textItem(view.rootObject(), u"Apply"_s));
        QTRY_COMPARE(count->property("value").toInt(), 5);

        click(textItem(view.rootObject(), u"Accounts"_s));
        QTRY_VERIFY((page = objectItem(view.rootObject(), u"elfvisionAccountsSettings"_s)));
        QTRY_VERIFY(page->property("ready").toBool());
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
            if (!qEnvironmentVariableIsEmpty("ELFVISION_KDE_CAPTURE_DIR")) {
                const auto originalSize = overviewWindow.size();
                overviewWindow.resize(400, 800);
                visual->setSize(overviewWindow.size());
                QTRY_VERIFY(textItem(overview, u"Refresh"_s));
                press(textItem(overview, u"Refresh"_s));
                QTRY_VERIFY(!textItem(overview, u"Waiting for the first reading"_s));
                if (auto *configuration = applet->property("configuration").value<QObject *>()) {
                    const auto theme = configuration->property("themeId");
                    configuration->setProperty("themeId", u"aurora-mesh-gradient"_s);
                    captureSettings(overviewWindow, u"demo-overview"_s);
                    configuration->setProperty("themeId", theme);
                } else {
                    captureSettings(overviewWindow, u"demo-overview"_s);
                }
                overviewWindow.resize(originalSize);
                visual->setSize(originalSize);
            }
            const bool initiallyExpanded = disclosure->property("checked").toBool();
            press(disclosure);
            QCOMPARE(disclosure->property("checked").toBool(), !initiallyExpanded);
            press(disclosure);
            QCOMPARE(disclosure->property("checked").toBool(), initiallyExpanded);
            visual->setExpanded(false);
            const auto desktopFormFactor = containment->formFactor();
            containment->setFormFactor(Plasma::Types::Horizontal);
            QQuickItem *indicatorItem = nullptr;
            QTRY_VERIFY((indicatorItem = visual->compactRepresentationItem()));
            QTRY_VERIFY(indicatorItem->property("natural").value<QJSValue>().toVariant().toMap()
                .value(u"count"_s).toInt() > 0);
            containment->setFormFactor(desktopFormFactor);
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
        QTRY_VERIFY(textItem(overlayRoot, u"Enter OAuth client details…"_s));
        press(textItem(overlayRoot, u"Enter OAuth client details…"_s), Qt::Key_Return);
        QQuickItem *oauthId = nullptr;
        QTRY_VERIFY((oauthId = objectItem(page, u"elfvisionOAuthClientId"_s)));
        auto *oauthSecret = objectItem(page, u"elfvisionOAuthClientSecret"_s);
        QVERIFY(oauthSecret);
        QVERIFY(oauthId->setProperty("text", u"synthetic-client"_s));
        QVERIFY(oauthSecret->setProperty("text", u"synthetic-secret"_s));
        QQuickItem *submit = nullptr;
        QTRY_VERIFY((submit = objectItem(page, u"elfvisionSubmitCredential"_s)) && submit->isEnabled());
        press(submit);
        const auto clientSaved = u"OAuth client saved. Connect the account in your browser to sign in."_s;
        QTRY_VERIFY(textItem(page, clientSaved));
        const auto savedCodexClient = [] {
            QFile config(qEnvironmentVariable("XDG_CONFIG_HOME") + u"/gnome-ai-quota/providers.local.json"_s);
            if (!config.open(QIODevice::ReadOnly))
                return QJsonObject{};
            return QJsonDocument::fromJson(config.readAll()).object().value(u"providers"_s).toObject()
                .value(u"codex"_s).toObject();
        };
        QVERIFY(savedCodexClient().value(u"clientId"_s).toString() == u"synthetic-client");
        QVERIFY(savedCodexClient().contains(u"clientSecret"_s));

        QQuickItem *accountActions = nullptr;
        QTRY_VERIFY((row = accountRow(page, liveId))
            && (accountActions = namedItem(row, u"Account actions"_s)) && accountActions->isEnabled());
        press(accountActions);
        QTRY_VERIFY(textItem(overlayRoot, u"Import OAuth client from local tool…"_s));
        press(textItem(overlayRoot, u"Import OAuth client from local tool…"_s), Qt::Key_Return);
        QQuickItem *oauthImport = nullptr;
        QTRY_VERIFY((oauthImport = findItem(overlayRoot, [](auto *item) {
            return item->property("text").toString().startsWith(u"Import the OAuth client ID and any available client secret"_s);
        })));
        click(textItem(oauthImport->parentItem(), u"OK"_s));
        QTRY_VERIFY(textItem(page, clientSaved));
        QTRY_VERIFY(savedCodexClient().value(u"clientId"_s).toString() == u"app_Aa1Bb2Cc3Dd4Ee5Ff6Gg7Hh8");
        QVERIFY(!savedCodexClient().contains(u"clientSecret"_s));

        QTRY_VERIFY((row = accountRow(page, liveId))
            && (accountActions = namedItem(row, u"Account actions"_s)) && accountActions->isEnabled());
        press(accountActions);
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

        // Pin and rearrange Demo accounts without changing the Live selection.
        if (auto *apply = textItem(view.rootObject(), u"Apply"_s); apply && apply->isEnabled())
            click(apply);
        click(textItem(view.rootObject(), u"Indicator"_s));
        QTRY_VERIFY((page = objectItem(view.rootObject(), u"elfvisionIndicatorSettings"_s)));
        press(objectItem(page, u"elfvisionPresentationSource"_s), Qt::Key_End);
        press(objectItem(page, u"elfvisionIndicatorSelection"_s), Qt::Key_End);
        QVERIFY(!original.isEmpty());
        const auto firstDemo = original.first().toMap();
        const auto firstDemoId = firstDemo.value(u"id"_s).toString();
        const auto firstDemoLabel = firstDemo.value(u"label"_s).toString();
        QTRY_VERIFY(accountRow(page, firstDemoId));
        press(textItem(accountRow(page, firstDemoId), firstDemoLabel));
        QTRY_VERIFY(accountRow(page, accountId));
        press(textItem(accountRow(page, accountId), u"lab"_s));
        QQuickItem *moveUp = nullptr;
        QTRY_VERIFY((moveUp = textItem(accountRow(page, accountId), u"Move lab up"_s)) && moveUp->isEnabled());
        press(moveUp);
        QCOMPARE(page->property("cfg_barDemoMode").toString(), u"manual"_s);
        QCOMPARE(page->property("cfg_barDemoIds").toString(), u"[\"%1\",\"%2\"]"_s.arg(accountId, firstDemoId));
        QCOMPARE(page->property("cfg_barLiveMode").toString(), u"auto"_s);
        QCOMPARE(page->property("cfg_barLiveIds").toString(), u"[]"_s);
        captureSettings(view, u"indicator-demo"_s);
        click(textItem(view.rootObject(), u"Apply"_s));

        // Hiding a Demo card persists a presentation preference while keeping the account enabled.
        click(textItem(view.rootObject(), u"Quota window"_s));
        QTRY_VERIFY((page = objectItem(view.rootObject(), u"elfvisionPopupSettings"_s)));
        press(objectItem(page, u"elfvisionPresentationSource"_s), Qt::Key_End);
        QQuickItem *card = nullptr;
        QTRY_VERIFY((card = textItem(page, u"lab"_s)));
        QVERIFY(card->property("checked").toBool());
        press(card);
        QVERIFY(!card->property("checked").toBool());
        QCOMPARE(page->property("cfg_popupDemoHidden").toString(), u"[\""_s + accountId + u"\"]"_s);
        QCOMPARE(page->property("cfg_popupLiveHidden").toString(), u"[]"_s);
        captureSettings(view, u"quota-window-narrow"_s, true);
        click(textItem(view.rootObject(), u"Apply"_s));

        // Publication and a single threshold edit round-trip through the service.
        click(textItem(view.rootObject(), u"Alerts"_s));
        QTRY_VERIFY((page = findItem(view.rootObject(), [](auto *item) {
            return textItem(item, u"Publish monitor alerts"_s) && item->property("client").isValid();
        })));
        QQuickItem *publication = nullptr;
        QTRY_VERIFY((publication = textItem(page, u"Publish monitor alerts"_s)));
        QTRY_VERIFY(publication->isEnabled());
        QCOMPARE(publication->property("checked").toBool(), true);
        captureSettings(view, u"alerts"_s);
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
        click(textItem(view.rootObject(), u"Appearance"_s));
        QTRY_VERIFY((page = objectItem(view.rootObject(), u"elfvisionAppearanceSettings"_s)));
        QTRY_VERIFY(page->property("editable").toBool());
        captureSettings(view, u"appearance"_s);
        captureSettings(view, u"appearance-narrow"_s, true);
        // Sampling both schemes never changes the shared setting or marks a draft dirty.
        QQuickItem *previewScheme = nullptr;
        QTRY_VERIFY((previewScheme = objectItem(page, u"elfvisionAppearancePreviewScheme"_s)));
        press(previewScheme, Qt::Key_End);
        auto *sample = objectItem(page, u"elfvisionAppearancePreview"_s);
        QVERIFY(sample);
        QTRY_VERIFY(QQmlProperty::read(sample, u"palette.base"_s).value<QColor>().lightness() < 128);
        QCOMPARE(configuration(page).value(u"appearance"_s).toMap().value(u"colorScheme"_s).toString(), u"system"_s);
        QVERIFY(!textItem(view.rootObject(), u"Apply"_s)->isEnabled());
        press(previewScheme, Qt::Key_Home);

        // Theme, material and effects changes reach the same popup renderer while the draft is open.
        QQuickItem *previewSurface = nullptr;
        QTRY_VERIFY((previewSurface = objectItem(page, u"elfvisionAppearancePreviewSurface"_s)));
        auto *themes = objectItem(page, u"elfvisionThemeChoice"_s);
        QVERIFY(themes);
        auto *themeCatalog = page->property("themeCatalog").value<QObject *>();
        QVERIFY(themeCatalog);
        const auto organicIndex = [themeCatalog] {
            const auto entries = themeCatalog->property("entries").toList();
            for (qsizetype index = 0; index < entries.size(); ++index) {
                if (entries[index].toMap().value(u"id"_s).toString() == u"organic-biophilic"_s)
                    return index + 1; // The system theme leads the menu.
            }
            return qsizetype{-1};
        };
        QTRY_VERIFY(organicIndex() >= 0);
        press(themes, Qt::Key_Home);
        for (qsizetype index = 0; index < organicIndex(); ++index)
            press(themes, Qt::Key_Down);
        QCOMPARE(page->property("cfg_themeId").toString(), u"organic-biophilic"_s);
        QCOMPARE(previewSurface->property("theme").value<QJSValue>().toVariant().toMap().value(u"motion"_s).toString(), u"leaves"_s);
        auto *effects = objectItem(page, u"elfvisionEffectsMode"_s);
        QVERIFY(effects);
        press(effects, Qt::Key_End);
        QCOMPARE(previewSurface->property("effects").toString(), u"full"_s);
        captureSettings(view, u"appearance-organic-full"_s);
        auto *material = objectItem(page, u"elfvisionPreviewMaterial"_s);
        QVERIFY(material);
        press(material, Qt::Key_End);
        QCOMPARE(previewSurface->property("material").toString(), u"frosted-glass"_s);
        QCOMPARE(previewSurface->property("appliedMaterial").toString(), u"frosted-glass"_s);
        captureSettings(view, u"appearance-frosted-preview"_s);
        auto *transparency = textItem(page, u"Allow transparency"_s);
        QVERIFY(transparency);
        press(transparency);
        QCOMPARE(previewSurface->property("appliedMaterial").toString(), u"opaque"_s);
        press(transparency);
        click(textItem(view.rootObject(), u"Apply"_s));
        click(textItem(view.rootObject(), u"Quota window"_s));
        QTRY_VERIFY(objectItem(view.rootObject(), u"elfvisionPopupSettings"_s));
        click(textItem(view.rootObject(), u"Appearance"_s));
        QTRY_VERIFY((page = objectItem(view.rootObject(), u"elfvisionAppearanceSettings"_s)));
        QTRY_VERIFY(page->property("editable").toBool());
        QCOMPARE(page->property("cfg_themeId").toString(), u"organic-biophilic"_s);
        QCOMPARE(page->property("cfg_effects").toString(), u"full"_s);
        QCOMPARE(page->property("cfg_material").toString(), u"frosted-glass"_s);
        sample = objectItem(page, u"elfvisionAppearancePreview"_s);
        QVERIFY(sample);

        QQuickItem *scheme = nullptr;
        QTRY_VERIFY((scheme = objectItem(page, u"elfvisionSharedColorScheme"_s)));
        QCOMPARE(scheme->property("currentText").toString(), u"System"_s);
        press(scheme, Qt::Key_End);
        QTRY_COMPARE(configuration(page).value(u"appearance"_s).toMap().value(u"colorScheme"_s).toString(), u"dark"_s);
        QCOMPARE(scheme->property("currentText").toString(), u"Dark"_s);
        const auto sampleBase = QQmlProperty::read(sample, u"palette.base"_s).value<QColor>();
        const auto sampleText = QQmlProperty::read(sample, u"palette.text"_s).value<QColor>();
        QVERIFY(sampleBase.isValid() && sampleBase.lightness() < 128);
        QVERIFY(sampleText.isValid() && sampleText.lightness() > 128);
        captureSettings(view, u"appearance-dark-preview"_s);
        auto *clock = choiceItem(page, u"24h"_s);
        QVERIFY(clock);
        QCOMPARE(clock->property("currentText").toString(), u"System"_s);
        press(clock, Qt::Key_End);
        QTRY_COMPARE(configuration(page).value(u"appearance"_s).toMap().value(u"clockFormat"_s).toString(), u"24h"_s);
        QCOMPARE(clock->property("currentText").toString(), u"24-hour"_s);
        QCOMPARE(configuration(page).value(u"appearance"_s).toMap().value(u"colorScheme"_s).toString(), u"dark"_s);

        // Presentation reset is staged and preserves accounts and shared preferences.
        click(textItem(view.rootObject(), u"Help and reset"_s));
        QQuickItem *restore = nullptr;
        QTRY_VERIFY((restore = textItem(view.rootObject(), u"Restore presentation"_s)));
        press(restore);
        QQuickItem *restorePrompt = nullptr;
        QTRY_VERIFY((restorePrompt = findItem(overlayRoot, [](auto *item) {
            return item->property("text").toString().startsWith(u"Restore this widget’s indicator"_s);
        })));
        click(textItem(restorePrompt->parentItem(), u"OK"_s));
        QTRY_VERIFY(!restorePrompt->isVisible());
        click(textItem(view.rootObject(), u"Apply"_s));
        click(textItem(view.rootObject(), u"Indicator"_s));
        QTRY_VERIFY((count = objectItem(view.rootObject(), u"elfvisionMaximumAccounts"_s)));
        QCOMPARE(count->property("value").toInt(), 3);
        click(textItem(view.rootObject(), u"Accounts"_s));
        QTRY_VERIFY((page = objectItem(view.rootObject(), u"elfvisionAccountsSettings"_s)));
        QTRY_VERIFY(configuration(page).value(u"connectors"_s).toList().size() == 1);
        QCOMPARE(demoAccounts(page).size(), original.size() + 1);
        QCOMPARE(configuration(page).value(u"appearance"_s).toMap().value(u"colorScheme"_s).toString(), u"dark"_s);

        // Provider links appear before a new account or credential operation is created.
        QQuickItem *apiProvider = nullptr;
        QTRY_VERIFY((apiProvider = namedItem(page, u"Provider"_s)));
        const auto providers = configuration(page).value(u"providers"_s).toList();
        const auto selectProvider = [&](const QString &id) {
            const auto match = std::find_if(providers.cbegin(), providers.cend(), [&](const auto &entry) {
                return entry.toMap().value(u"id"_s) == id;
            });
            QVERIFY(match != providers.cend());
            QVERIFY(apiProvider->setProperty("currentIndex", int(match - providers.cbegin())));
            QCOMPARE(apiProvider->property("currentValue").toString(), id);
        };
        selectProvider(u"anthropic-api"_s);
        press(textItem(page, u"Add account"_s));
        QTRY_VERIFY(textItem(overlayRoot, u"Open Claude organization settings"_s));
        QVERIFY(textItem(overlayRoot, u"Open Claude Console Admin keys"_s));
        QVERIFY(!objectItem(page, u"elfvisionCredentialInput"_s));
        captureSettings(view, u"anthropic-api-guide"_s, true);
        QTest::keyClick(&view, Qt::Key_Escape);
        QTRY_VERIFY(!textItem(overlayRoot, u"Open Claude Console Admin keys"_s));
        QCOMPARE(configuration(page).value(u"connectors"_s).toList().size(), 1);

        selectProvider(u"gemini-api"_s);
        press(textItem(page, u"Add account"_s));
        QTRY_VERIFY(textItem(overlayRoot, u"Open Google Cloud project settings"_s));
        QVERIFY(!textItem(overlayRoot, u"Open Claude Console Admin keys"_s));
        QQuickItem *projectField = nullptr;
        QTRY_VERIFY((projectField = objectItem(overlayRoot, u"elfvisionAccountValue"_s)));
        QVERIFY(projectField->setProperty("text", u"my-project-id"_s));
        press(projectField, Qt::Key_Return);
        QVERIFY(textItem(overlayRoot, u"Open Google Cloud project settings"_s));
        QTest::keyClick(&view, Qt::Key_Escape);
        QTRY_VERIFY(!textItem(overlayRoot, u"Open Google Cloud project settings"_s));
        QCOMPARE(configuration(page).value(u"connectors"_s).toList().size(), 1);

        selectProvider(u"openai-api"_s);
        press(textItem(page, u"Add account"_s));
        QTRY_VERIFY(textItem(overlayRoot, u"Open OpenAI Admin keys"_s));
        QCOMPARE(configuration(page).value(u"connectors"_s).toList().size(), 1);
        click(textItem(overlayRoot, u"Continue"_s));
        QTRY_VERIFY(objectItem(page, u"elfvisionCredentialInput"_s));
        press(textItem(page, u"Cancel operation"_s));
        QTRY_COMPARE(configuration(page).value(u"connectors"_s).toList().size(), 2);

        selectProvider(u"gemini-api"_s);
        press(textItem(page, u"Add account"_s));
        QTRY_VERIFY((projectField = objectItem(overlayRoot, u"elfvisionAccountValue"_s)));
        QVERIFY(projectField->setProperty("text", u"123456789012"_s));
        press(projectField, Qt::Key_Return);
        QTRY_VERIFY(textItem(overlayRoot, u"Open Google OAuth clients"_s));
        QVERIFY(textItem(overlayRoot, u"Open Google OAuth audience"_s));
        QVERIFY(!objectItem(page, u"elfvisionOAuthClientId"_s));
        QTest::keyClick(&view, Qt::Key_Escape);
        QTRY_VERIFY(textItem(page, u"Continue setup"_s));
    }
};

QTEST_MAIN(ConfigRuntime)
#include "kdeConfigRuntime.moc"
