#include "panelclient.h"

#include <QDBusPendingCallWatcher>
#include <QDBusServiceWatcher>
#include <QFile>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QRegularExpression>
#include <QUuid>

#include <cmath>
#include <limits>
#include <sys/stat.h>
#include <unistd.h>

namespace {
const auto interfaceName = QStringLiteral("io.github.dandgabr.Elfvision1");
const auto objectPath = QStringLiteral("/io/github/dandgabr/Elfvision1");
const auto busDaemon = QStringLiteral("org.freedesktop.DBus");
const auto daemonPath = QStringLiteral("/org/freedesktop/DBus");
const auto local = QStringLiteral("org.freedesktop.DBus.Local");
const auto localPath = QStringLiteral("/org/freedesktop/DBus/Local");
constexpr qsizetype maxBytes = 256 * 1024;

QString privateBusAddress()
{
    const QString address = qEnvironmentVariable("DBUS_SESSION_BUS_ADDRESS");
    static const QRegularExpression socketAddress(QStringLiteral(R"(^unix:path=(/[^,;%]+)(?:,guid=[a-f0-9]{32})?$)"));
    const QString path = socketAddress.match(address).captured(1);
    if (path.isEmpty())
        return {};
    const QByteArray socket = QFile::encodeName(path);
    const QByteArray parent = QFile::encodeName(path.left(path.lastIndexOf(u'/')));
    struct stat directory {}, file {};
    const auto uid = geteuid();
    if (lstat(parent.constData(), &directory) != 0 || lstat(socket.constData(), &file) != 0 ||
        directory.st_uid != uid || file.st_uid != uid || !S_ISDIR(directory.st_mode) ||
        (directory.st_mode & 0077) != 0 || !S_ISSOCK(file.st_mode))
        return {};
    return address;
}

QJsonObject payload(const QDBusMessage &reply)
{
    const auto args = reply.arguments();
    if (reply.type() != QDBusMessage::ReplyMessage || args.size() != 1 || args.front().metaType().id() != QMetaType::QString)
        return {};
    const auto text = args.front().toString();
    if (text.size() > maxBytes)
        return {};
    const auto bytes = text.toUtf8();
    return bytes.size() <= maxBytes ? QJsonDocument::fromJson(bytes).object() : QJsonObject();
}

bool matches(const QJsonObject &object, const QString &profile, const QString &mode)
{
    return object.value(QStringLiteral("schemaVersion")).toDouble() == 1 &&
        object.value(QStringLiteral("profile")).toString() == profile &&
        object.value(QStringLiteral("mode")).toString() == mode;
}
}

PanelClient::PanelClient(QObject *parent)
    : QObject(parent)
{
    m_retry.setSingleShot(true);
    m_retry.setInterval(1000);
    connect(&m_retry, &QTimer::timeout, this, [this] {
        if (!m_bus || !m_bus->isConnected())
            connectBus();
        else
            synchronize();
    });
    // Some Qt transports report an isolated bus loss via isConnected() only.
    m_health.setInterval(2000);
    connect(&m_health, &QTimer::timeout, this, [this] {
        if (m_bus && !m_bus->isConnected())
            disconnected();
    });
}

PanelClient::~PanelClient()
{
    closeBus();
}

void PanelClient::select(bool demo, const QString &profile)
{
    const QString mode = demo ? QStringLiteral("demo") : QStringLiteral("live");
    const QString id = demo ? QStringLiteral("default") : profile.trimmed().toLower();
    if (m_mode == mode && m_profile == id)
        return;
    closeBus();
    m_mode = mode;
    m_profile = id;
    m_connectors.clear();
    m_alerts.clear();
    static const QRegularExpression uuid(QStringLiteral("^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$"));
    if (!demo && !uuid.match(id).hasMatch()) {
        m_name.clear();
        setState(QStringLiteral("profile_missing"));
        return;
    }
    QString suffix = demo ? QString(32, u'0') : id;
    suffix.remove(u'-');
    m_name = interfaceName + QStringLiteral(".p") + suffix;
    setState(QStringLiteral("connecting"));
    connectBus();
}

void PanelClient::closeBus()
{
    ++m_generation;
    ++m_readSerial;
    m_retry.stop();
    m_health.stop();
    delete m_watcher;
    m_watcher = nullptr;
    if (m_bus) {
        m_bus.reset();
        QDBusConnection::disconnectFromBus(m_connectionName);
    }
    m_owner.clear();
    m_receipt.clear();
    m_alerts.clear();
    m_revision = -1;
    m_requested = 0;
    m_reading = m_compatible = m_refreshing = false;
}

void PanelClient::connectBus()
{
    closeBus();
    const auto address = privateBusAddress();
    if (address.isEmpty()) {
        setState(QStringLiteral("ipc_unavailable"));
        m_retry.start();
        return;
    }
    m_connectionName = QUuid::createUuid().toString(QUuid::WithoutBraces);
    m_bus.emplace(QDBusConnection::connectToBus(address, m_connectionName));
    if (!m_bus->isConnected()) {
        disconnected();
        return;
    }
    m_health.start();
    m_bus->connect(QString(), localPath, local, QStringLiteral("Disconnected"), this, SLOT(disconnected()));
    m_watcher = new QDBusServiceWatcher(m_name, *m_bus, QDBusServiceWatcher::WatchForOwnerChange, this);
    connect(m_watcher, &QDBusServiceWatcher::serviceOwnerChanged, this,
            [this](const QString &, const QString &, const QString &owner) { setOwner(owner); });
    auto message = QDBusMessage::createMethodCall(busDaemon, daemonPath, busDaemon, QStringLiteral("GetNameOwner"));
    message << m_name;
    call(message, [this](const QDBusMessage &reply) {
        const auto args = reply.arguments();
        setOwner(reply.type() == QDBusMessage::ReplyMessage && args.size() == 1 ? args.front().toString() : QString());
    });
}

void PanelClient::disconnected()
{
    closeBus();
    setState(QStringLiteral("ipc_disconnected"));
    if (!m_name.isEmpty())
        m_retry.start();
}

void PanelClient::setState(const QString &state)
{
    m_state = state;
    emit changed();
}

void PanelClient::call(QDBusMessage message, std::function<void(const QDBusMessage &)> done, bool reading)
{
    message.setAutoStartService(false);
    auto *pending = new QDBusPendingCallWatcher(m_bus->asyncCall(message, 3000), this);
    const auto generation = m_generation;
    const auto serial = reading ? ++m_readSerial : 0;
    connect(pending, &QDBusPendingCallWatcher::finished, this, [this, generation, serial, done = std::move(done)](auto *watcher) {
        const auto reply = watcher->reply();
        watcher->deleteLater();
        const bool currentRead = serial != 0 && serial == m_readSerial;
        if (currentRead)
            m_reading = false;
        if (generation == m_generation)
            done(reply);
        else if (currentRead)
            synchronize();
    });
}

void PanelClient::setOwner(const QString &owner)
{
    if (!m_owner.isEmpty())
        m_bus->disconnect(m_owner, objectPath, interfaceName, QStringLiteral("Changed"), this, SLOT(announce(quint32,QDBusMessage)));
    ++m_generation;
    m_retry.stop();
    m_owner = owner;
    m_receipt.clear();
    m_alerts.clear();
    m_requested = 0;
    m_revision = -1;
    m_compatible = m_refreshing = false;
    if (owner.isEmpty()) {
        setState(QStringLiteral("service_absent"));
        return;
    }
    if (!owner.startsWith(u':') ||
        !m_bus->connect(owner, objectPath, interfaceName, QStringLiteral("Changed"), this, SLOT(announce(quint32,QDBusMessage)))) {
        setState(QStringLiteral("ipc_unavailable"));
        return;
    }
    setState(QStringLiteral("connecting"));
    synchronize();
}

void PanelClient::announce(quint32 revision, const QDBusMessage &message)
{
    if (message.service() != m_owner)
        return;
    m_requested = qMax(m_requested, revision);
    if (qint64(m_requested) > m_revision)
        synchronize();
}

void PanelClient::synchronize()
{
    if (m_owner.isEmpty() || m_reading || m_retry.isActive() || m_state == QStringLiteral("ipc_incompatible"))
        return;
    m_reading = true;
    const auto method = m_compatible ? QStringLiteral("GetSnapshot") : QStringLiteral("GetCapabilities");
    call(QDBusMessage::createMethodCall(m_owner, objectPath, interfaceName, method), [this](const QDBusMessage &reply) {
        if (reply.type() == QDBusMessage::ErrorMessage) {
            if (reply.errorName() == interfaceName + QStringLiteral(".SnapshotTooLarge"))
                setState(QStringLiteral("snapshot_too_large"));
            else
                setState(QStringLiteral("ipc_unavailable"));
            m_retry.start();
            return;
        }
        const auto data = payload(reply);
        if (!matches(data, m_profile, m_mode)) {
            setState(QStringLiteral("ipc_incompatible"));
            return;
        }
        if (!m_compatible) {
            m_compatible = true;
            synchronize();
            return;
        }
        const double revision = data.value(QStringLiteral("revision")).toDouble(-1);
        const auto rows = data.value(QStringLiteral("connectors"));
        if (revision < 0 || revision > std::numeric_limits<quint32>::max() || std::floor(revision) != revision ||
            !rows.isArray() || rows.toArray().size() > 32) {
            setState(QStringLiteral("ipc_incompatible"));
            return;
        }
        if (revision < qMax(qint64(m_requested), m_revision)) {
            m_retry.start();
            return;
        }
        if (revision <= m_revision && m_state == QStringLiteral("ready"))
            return;
        m_revision = qint64(revision);
        m_receipt.clear();
        m_connectors = rows.toArray().toVariantList();
        m_alerts = data.value(QStringLiteral("alerts")).toArray().toVariantList().mid(0, 10);
        setState(QStringLiteral("ready"));
    }, true);
}

void PanelClient::refresh()
{
    if (m_state != QStringLiteral("ready") || !m_compatible || m_refreshing)
        return;
    m_refreshing = true;
    call(QDBusMessage::createMethodCall(m_owner, objectPath, interfaceName, QStringLiteral("Refresh")),
         [this](const QDBusMessage &reply) {
        m_refreshing = false;
        const auto result = payload(reply).value(QStringLiteral("result")).toString();
        m_receipt = result == QStringLiteral("accepted") || result == QStringLiteral("grouped") ||
            result == QStringLiteral("limited") ? result : QStringLiteral("failed");
        emit changed();
    });
}
