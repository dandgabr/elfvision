#include "themeCatalog.h"

#include <KWindowEffects>
#include <Plasma/Theme>

#include <QCoreApplication>
#include <QDesktopServices>
#include <QDir>
#include <QEvent>
#include <QFileInfo>
#include <QFontDatabase>
#include <QJsonDocument>
#include <QJsonObject>
#include <QQuickWindow>
#include <QRegion>
#include <QSet>
#include <QStandardPaths>
#include <QUrl>

namespace {
QString helperPath(const QString &name)
{
    const QString relative = QStringLiteral("desktop/kde/") + name;
    const QString packaged = QDir(QStringLiteral(ELFVISION_PACKAGED_THEME_ROOT)).filePath(relative);
    if (QFileInfo(packaged).isFile())
        return packaged;
    return QDir(QStringLiteral(ELFVISION_SOURCE_THEME_ROOT)).filePath(relative);
}

Plasma::Theme *plasmaTheme()
{
    static auto theme = new Plasma::Theme(QCoreApplication::instance());
    return theme;
}

QQuickItem *popupFrame(QWindow *window)
{
    auto *quickWindow = qobject_cast<QQuickWindow *>(window);
    if (!quickWindow || (!window->inherits("PlasmaQuick::AppletPopup") && !window->inherits("PlasmaQuick::Dialog")))
        return nullptr;

    // Plasma exposes themed and solid window frames, but no paint-free frame that keeps
    // its margins, mask and shadows. Suppress just that item's paint on known Plasma
    // popup implementations. Leave unfamiliar popup implementations untouched.
    for (auto *item : quickWindow->contentItem()->childItems()) {
        if (item->inherits("PlasmaQuick::DialogBackground"))
            return item;
    }
    return nullptr;
}
}

ThemeCatalog::ThemeCatalog(QObject *parent)
    : QObject(parent)
{
    m_timeout.setSingleShot(true);
    m_process.setStandardErrorFile(QProcess::nullDevice());
    connect(&m_process, &QProcess::readyReadStandardOutput, this, [this] {
        m_output += m_process.readAllStandardOutput();
        if (m_output.size() > 2 * 1024 * 1024)
            m_process.kill();
    });
    connect(&m_process, &QProcess::finished, this, [this](int code, QProcess::ExitStatus status) {
        finish(status == QProcess::NormalExit && code == 0);
    });
    connect(&m_process, &QProcess::errorOccurred, this, [this](QProcess::ProcessError error) {
        if (error == QProcess::FailedToStart)
            finish(false);
    });
    connect(&m_timeout, &QTimer::timeout, &m_process, &QProcess::kill);
    m_popupBlurUpdate.setSingleShot(true);
    connect(&m_popupBlurUpdate, &QTimer::timeout, this, [this] {
        if (m_popupWindow) {
            KWindowEffects::enableBlurBehind(m_popupWindow, m_popupMaterial == QStringLiteral("frosted-glass"),
                                             m_popupWindow->mask());
            // Wayland applies the blur change on the next surface commit. Request a
            // frame even when only the compositor material changed.
            static_cast<QQuickWindow *>(m_popupWindow.data())->update();
        }
    });
    connect(plasmaTheme(), &Plasma::Theme::themeChanged, this, [this] {
        Q_EMIT frostedSupportedChanged();
        schedulePopupBlur();
    });
    QTimer::singleShot(0, this, &ThemeCatalog::refresh);
}

ThemeCatalog::~ThemeCatalog()
{
    clearPopupMaterial();
    m_timeout.stop();
    m_process.disconnect(this);
    if (m_process.state() != QProcess::NotRunning) {
        m_process.kill();
        m_process.waitForFinished(1000);
    }
}

bool ThemeCatalog::frostedSupported() const
{
    return KWindowEffects::isEffectAvailable(KWindowEffects::BlurBehind);
}

bool ThemeCatalog::nativeFrosted(QWindow *window) const
{
    return ownsPopupFrame(window) && frostedSupported();
}

bool ThemeCatalog::ownsPopupFrame(QWindow *window) const
{
    return popupFrame(window) != nullptr;
}

void ThemeCatalog::setPopupMaterial(QWindow *window, const QString &material)
{
    if (window != m_popupWindow)
        clearPopupMaterial();
    auto *frame = popupFrame(window);
    if (!frame)
        return;

    if (window != m_popupWindow) {
        m_popupWindow = window;
        m_popupFrame = frame;
        m_popupFrameOpacity = frame->opacity();
        frame->setOpacity(0);
        window->installEventFilter(this);
        connect(frame, SIGNAL(maskChanged()), this, SLOT(schedulePopupBlur()));
    }
    m_popupMaterial = material;
    schedulePopupBlur();
}

void ThemeCatalog::clearPopupMaterial()
{
    m_popupBlurUpdate.stop();
    if (m_popupFrame) {
        m_popupFrame->disconnect(this);
        m_popupFrame->setOpacity(m_popupFrameOpacity);
        m_popupFrame.clear();
    }
    if (m_popupWindow) {
        m_popupWindow->removeEventFilter(this);
        KWindowEffects::enableBlurBehind(m_popupWindow, plasmaTheme()->blurBehindEnabled(), m_popupWindow->mask());
        m_popupWindow.clear();
    }
}

void ThemeCatalog::schedulePopupBlur()
{
    if (m_popupWindow)
        m_popupBlurUpdate.start();
}

bool ThemeCatalog::eventFilter(QObject *object, QEvent *event)
{
    if (object == m_popupWindow && event->type() == QEvent::Show) {
        Q_EMIT frostedSupportedChanged();
        schedulePopupBlur();
    }
    return QObject::eventFilter(object, event);
}

void ThemeCatalog::refreshFonts()
{
    const auto families = QFontDatabase::families();
    if (families != m_fontFamilies) {
        m_fontFamilies = families;
        Q_EMIT fontFamiliesChanged();
    }
}

void ThemeCatalog::refresh()
{
    if (m_operation != Operation::Idle)
        return;
    refreshFonts();
    Q_EMIT frostedSupportedChanged();
    if (m_status == QStringLiteral("catalog-failed"))
        setStatus({});
    start(Operation::Catalog, QStringLiteral("themeCatalog.js"));
}

bool ThemeCatalog::openFolder()
{
    const QDir data(QStandardPaths::writableLocation(QStandardPaths::GenericDataLocation));
    const QString app = data.filePath(QStringLiteral("gnome-ai-quota"));
    const QString directory = QDir(app).filePath(QStringLiteral("themes"));
    return !QFileInfo(app).isSymLink() && !QFileInfo(directory).isSymLink() && QDir().mkpath(directory)
        && QDesktopServices::openUrl(QUrl::fromLocalFile(directory));
}

void ThemeCatalog::installFonts(const QStringList &ids)
{
    if (m_operation != Operation::Idle || ids.isEmpty())
        return;
    QSet<QString> available;
    for (const auto &file : m_suggested)
        available.insert(file.toMap().value(QStringLiteral("id")).toString());
    QSet<QString> requested;
    for (const auto &id : ids) {
        if (!available.contains(id) || requested.contains(id)) {
            setStatus(QStringLiteral("invalid-selection"));
            return;
        }
        requested.insert(id);
    }
    start(Operation::Fonts, QStringLiteral("fontInstall.js"), ids);
}

void ThemeCatalog::start(Operation operation, const QString &script, const QStringList &args)
{
    const QString executable = QStandardPaths::findExecutable(QStringLiteral("gjs"));
    m_operation = operation;
    m_output.clear();
    if (operation == Operation::Fonts)
        setStatus(QStringLiteral("installing"));
    if (executable.isEmpty()) {
        finish(false);
        return;
    }
    m_timeout.start(operation == Operation::Fonts ? 130000 : 8000);
    m_process.start(executable, QStringList{QStringLiteral("-m"), helperPath(script)} + args);
}

void ThemeCatalog::finish(bool succeeded)
{
    m_timeout.stop();
    const auto operation = m_operation;
    m_operation = Operation::Idle;
    m_output += m_process.readAllStandardOutput();
    const auto response = succeeded ? QJsonDocument::fromJson(m_output).object() : QJsonObject{};
    m_output.clear();
    if (operation == Operation::Catalog) {
        if (!response.value(QStringLiteral("entries")).isArray()) {
            setStatus(QStringLiteral("catalog-failed"));
            return;
        }
        m_entries = response.value(QStringLiteral("entries")).toVariant().toList();
        m_rejected = response.value(QStringLiteral("rejected")).toVariant().toList();
        m_suggested = response.value(QStringLiteral("suggested")).toVariant().toList();
        Q_EMIT catalogChanged();
    } else if (operation == Operation::Fonts) {
        if (response.value(QStringLiteral("status")).toString() == QStringLiteral("installed")) {
            refreshFonts();
            setStatus(QStringLiteral("installed"));
        } else {
            const QString reason = response.value(QStringLiteral("reason")).toString();
            setStatus(reason == QStringLiteral("download_failed") ? QStringLiteral("download-failed") : QStringLiteral("install-failed"));
        }
    }
}

void ThemeCatalog::setStatus(const QString &status)
{
    if (m_status == status)
        return;
    m_status = status;
    Q_EMIT statusChanged();
}
