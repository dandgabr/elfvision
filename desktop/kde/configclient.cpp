#include "configclient.h"
#include "privatebus.h"

#include <QDBusPendingCallWatcher>
#include <QDBusServiceWatcher>
#include <QDBusUnixFileDescriptor>
#include <QDesktopServices>
#include <QFileInfo>
#include <QHash>
#include <QJsonDocument>
#include <QJsonObject>
#include <QProcess>
#include <QRegularExpression>
#include <QStandardPaths>
#include <QUrl>
#include <QUuid>

#include <cmath>
#include <fcntl.h>
#include <unistd.h>

using namespace Qt::StringLiterals;

namespace {
const auto interfaceName = u"io.github.dandgabr.Elfvision.Config1"_s;
const auto objectPath = u"/io/github/dandgabr/Elfvision/Config1"_s;
const auto changeSignal = u"ConfigurationChanged"_s;
const auto busDaemon = u"org.freedesktop.DBus"_s;
constexpr qsizetype maxResponse = 256 * 1024;
constexpr qsizetype maxInput = 8192;

QVariantMap payload(const QDBusMessage &reply)
{
    const auto args = reply.arguments();
    if (reply.type() != QDBusMessage::ReplyMessage || args.size() != 1
        || args.front().metaType().id() != QMetaType::QString || args.front().toString().size() > maxResponse)
        return {};
    const auto bytes = args.front().toString().toUtf8();
    if (bytes.size() > maxResponse)
        return {};
    return QJsonDocument::fromJson(bytes).object().toVariantMap();
}

bool compatible(const QVariantMap &data)
{
    return data.value(u"schemaVersion"_s).toDouble() == 1.0;
}

QString errorCode(const QVariantMap &data)
{
    static const QRegularExpression code(u"^[a-z][a-z0-9_-]{0,47}$"_s);
    const auto value = data.value(u"error"_s).toString();
    return code.match(value).hasMatch() ? value : u"request_failed"_s;
}

bool liveOperation(const QString &state)
{
    return state == u"pending"_s || state == u"input"_s || state == u"authorize"_s;
}

QString authorizationHost(const QVariantMap &configuration, const QVariant &connector)
{
    static const QHash<QString, QString> hosts{
        {u"codex"_s, u"auth.openai.com"_s},
        {u"claude"_s, u"claude.com"_s},
        {u"antigravity"_s, u"accounts.google.com"_s},
        {u"gemini-api"_s, u"accounts.google.com"_s},
    };
    const auto connectors = configuration.value(u"connectors"_s).toList();
    for (const auto &entry : connectors) {
        const auto row = entry.toMap();
        if (row.value(u"id"_s) == connector)
            return hosts.value(row.value(u"providerId"_s).toString());
    }
    return {};
}
}

ConfigClient::ConfigClient(QObject *parent)
    : QObject(parent)
{
    m_health.setInterval(1500);
    connect(&m_health, &QTimer::timeout, this, [this] {
        if (!m_bus || !m_bus->isConnected())
            connectBus();
        else if (m_state == u"ipc_unavailable"_s)
            refresh();
    });
    m_poll.setInterval(350);
    connect(&m_poll, &QTimer::timeout, this, &ConfigClient::poll);
}

ConfigClient::~ConfigClient()
{
    close();
    disconnectBus();
}

void ConfigClient::open()
{
    if (m_open)
        return;
    m_open = true;
    m_error.clear();
    m_health.start();
    connectBus();
}

void ConfigClient::close()
{
    if (!m_open)
        return;
    if (m_bus && !m_owner.isEmpty() && activeOperation())
        m_bus->send(message(u"CancelOperation"_s, {m_operation.value(u"id"_s)}));
    m_open = false;
    m_health.stop();
    m_poll.stop();
    // The connection owns the operation, including BeginOperation requests still in flight.
    disconnectBus();
    m_state.clear();
    emit changed();
}

void ConfigClient::launch()
{
    if (!m_open || m_state != u"service_absent"_s)
        return;
    const auto bundled = QStringLiteral(ELFVISION_PACKAGED_LAUNCHER);
    const auto executable = QFileInfo(bundled).isExecutable() ? bundled : QStandardPaths::findExecutable(u"elfvision"_s);
    QProcess service;
    service.setProgram(executable);
    service.setArguments({u"configure-service"_s});
    service.setStandardInputFile(QProcess::nullDevice());
    service.setStandardOutputFile(QProcess::nullDevice());
    service.setStandardErrorFile(QProcess::nullDevice());
    if (executable.isEmpty() || !service.startDetached()) {
        m_error = u"launch_failed"_s;
        emit changed();
        return;
    }
    m_error.clear();
    m_state = u"connecting"_s;
    emit changed();
    QTimer::singleShot(4500, this, [this, generation = m_generation] {
        if (m_open && generation == m_generation && m_owner.isEmpty()) {
            m_state = u"service_absent"_s;
            m_error = u"launch_failed"_s;
            emit changed();
        }
    });
}

void ConfigClient::connectBus()
{
    disconnectBus();
    const auto address = privateBusAddress();
    if (address.isEmpty()) {
        m_state = u"ipc_unavailable"_s;
        emit changed();
        return;
    }
    m_state = u"connecting"_s;
    emit changed();
    m_connectionName = QUuid::createUuid().toString(QUuid::WithoutBraces);
    m_bus.emplace(QDBusConnection::connectToBus(address, m_connectionName));
    if (!m_bus->isConnected()) {
        m_state = u"ipc_unavailable"_s;
        emit changed();
        return;
    }
    m_watcher = new QDBusServiceWatcher(interfaceName, *m_bus, QDBusServiceWatcher::WatchForOwnerChange, this);
    connect(m_watcher, &QDBusServiceWatcher::serviceOwnerChanged, this,
            [this](const QString &, const QString &, const QString &owner) {
        if (m_open)
            setOwner(owner);
    });
    auto lookup = QDBusMessage::createMethodCall(busDaemon, u"/org/freedesktop/DBus"_s, busDaemon, u"GetNameOwner"_s);
    lookup << interfaceName;
    call(lookup, [this](const QDBusMessage &reply) {
        setOwner(reply.type() == QDBusMessage::ReplyMessage ? reply.arguments().value(0).toString() : QString());
    });
}

void ConfigClient::disconnectBus()
{
    setOwner({});
    delete m_watcher;
    m_watcher = nullptr;
    if (m_bus) {
        m_bus.reset();
        QDBusConnection::disconnectFromBus(m_connectionName);
    }
}

void ConfigClient::setOwner(const QString &owner)
{
    const auto nextOwner = owner.startsWith(u':') ? owner : QString();
    const bool ownerReplaced = m_owner != nextOwner;
    if (!ownerReplaced && !nextOwner.isEmpty())
        return;
    if (!m_owner.isEmpty() && m_bus)
        m_bus->disconnect(m_owner, objectPath, interfaceName, changeSignal, this, SLOT(configurationChanged(QString,QDBusMessage)));
    ++m_generation;
    m_owner = nextOwner;
    m_compatible = m_reading = m_refreshPending = m_mutating = m_polling = false;
    m_poll.stop();
    m_configuration.clear();
    m_operation.clear();
    m_authorizationHost.clear();
    m_error.clear();
    m_state = m_owner.isEmpty() ? u"service_absent"_s : u"connecting"_s;
    if (ownerReplaced)
        emit ownerChanged();
    emit changed();
    if (m_owner.isEmpty())
        return;
    m_bus->connect(m_owner, objectPath, interfaceName, changeSignal, this, SLOT(configurationChanged(QString,QDBusMessage)));
    refresh();
}

void ConfigClient::configurationChanged(const QString &, const QDBusMessage &signal)
{
    if (m_open && signal.service() == m_owner)
        refresh();
}

QDBusMessage ConfigClient::message(const QString &method, const QVariantList &args) const
{
    auto request = QDBusMessage::createMethodCall(m_owner, objectPath, interfaceName, method);
    request.setAutoStartService(false);
    request.setArguments(args);
    return request;
}

void ConfigClient::call(QDBusMessage request, std::function<void(const QDBusMessage &)> done)
{
    request.setAutoStartService(false);
    auto *pending = new QDBusPendingCallWatcher(m_bus->asyncCall(request, 5000), this);
    connect(pending, &QDBusPendingCallWatcher::finished, this,
            [this, generation = m_generation, done = std::move(done)](auto *watcher) {
        const auto reply = watcher->reply();
        watcher->deleteLater();
        if (m_open && generation == m_generation)
            done(reply);
    });
}

void ConfigClient::refresh()
{
    if (m_owner.isEmpty())
        return;
    if (m_reading || m_mutating) {
        m_refreshPending = true;
        return;
    }
    m_reading = true;
    m_refreshPending = false;
    emit changed();
    call(message(m_compatible ? u"GetConfiguration"_s : u"GetCapabilities"_s, {}), [this](const QDBusMessage &reply) {
        m_reading = false;
        const auto data = payload(reply);
        if (reply.type() == QDBusMessage::ErrorMessage) {
            m_state = u"ipc_unavailable"_s;
        } else if (!compatible(data)) {
            m_state = u"ipc_incompatible"_s;
        } else if (data.contains(u"error"_s)) {
            m_state = u"ipc_unavailable"_s;
            m_error = errorCode(data);
        } else if (!m_compatible) {
            m_compatible = true;
            refresh();
            return;
        } else if (!readConfiguration(data)) {
            m_state = u"ipc_incompatible"_s;
        } else {
            m_state = u"ready"_s;
        }
        emit changed();
        if (m_refreshPending)
            refresh();
    });
}

bool ConfigClient::readConfiguration(const QVariantMap &data)
{
    static const QRegularExpression uuid(u"^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$"_s);
    const auto profile = data.value(u"profile"_s);
    const double revision = data.value(u"revision"_s).toDouble();
    if (!data.contains(u"profile"_s) || (!profile.isNull() && !uuid.match(profile.toString()).hasMatch())
        || !data.contains(u"revision"_s) || revision < 0 || revision > 9007199254740991.0 || std::floor(revision) != revision
        || data.value(u"connectors"_s).metaType().id() != QMetaType::QVariantList
        || data.value(u"providers"_s).metaType().id() != QMetaType::QVariantList)
        return false;
    m_configuration = data;
    return true;
}

void ConfigClient::apply(const QVariantMap &request)
{
    this->request(u"ApplyChanges"_s, request, false);
}

void ConfigClient::begin(const QVariantMap &request)
{
    this->request(u"BeginOperation"_s, request, true);
}

void ConfigClient::request(const QString &method, QVariantMap data, bool operation)
{
    if (m_state != u"ready"_s || busy())
        return;
    if (!data.contains(u"revision"_s))
        data.insert(u"revision"_s, m_configuration.value(u"revision"_s));
    if (operation) {
        m_operation.clear();
        m_authorizationHost = data.value(u"action"_s).toString() == u"connect"_s
            ? authorizationHost(m_configuration, data.value(u"connector"_s)) : QString();
    }
    m_error.clear();
    mutate(method, {QString::fromUtf8(QJsonDocument(QJsonObject::fromVariantMap(data)).toJson(QJsonDocument::Compact))}, operation);
}

void ConfigClient::mutate(const QString &method, QVariantList args, bool operation)
{
    m_mutating = true;
    ++m_operationGeneration;
    emit changed();
    call(message(method, args), [this, operation](const QDBusMessage &reply) {
        m_mutating = false;
        const auto data = payload(reply);
        if (!compatible(data) || (data.contains(u"error"_s) && !data.contains(u"state"_s))) {
            m_error = errorCode(data);
        } else if (operation) {
            receiveOperation(data);
        } else {
            readConfiguration(data);
        }
        if (!operation || !activeOperation() || m_refreshPending)
            refresh();
        emit changed();
    });
}

bool ConfigClient::activeOperation() const
{
    return liveOperation(m_operation.value(u"state"_s).toString());
}

void ConfigClient::receiveOperation(const QVariantMap &data)
{
    const auto id = data.value(u"id"_s).toString();
    const auto state = data.value(u"state"_s).toString();
    const auto previous = m_operation.value(u"id"_s).toString();
    if (id.isEmpty() || id.size() > 128 || (!previous.isEmpty() && previous != id)
        || (!liveOperation(state) && state != u"succeeded"_s && state != u"failed"_s && state != u"cancelled"_s)) {
        m_error = u"request_failed"_s;
        return;
    }
    m_operation = data;
    if (state == u"failed"_s)
        m_error = errorCode(data);
    if (activeOperation() && !m_poll.isActive())
        m_poll.start();
    else if (!activeOperation())
        m_poll.stop();
}

void ConfigClient::poll()
{
    if (!activeOperation() || m_polling || m_mutating)
        return;
    m_polling = true;
    call(message(u"GetOperation"_s, {m_operation.value(u"id"_s)}),
         [this, generation = m_operationGeneration](const QDBusMessage &reply) {
        m_polling = false;
        // A CancelOperation or SubmitInput may already be replacing this reply.
        if (generation != m_operationGeneration || m_mutating || !activeOperation())
            return;
        const auto data = payload(reply);
        if (!compatible(data) || (data.contains(u"error"_s) && !data.contains(u"state"_s))) {
            m_error = errorCode(data);
            if (m_error == u"not_found"_s) {
                m_operation.clear();
                m_poll.stop();
                refresh();
            }
            emit changed();
            return;
        }
        if (data != m_operation) {
            receiveOperation(data);
            if (!activeOperation())
                refresh();
            emit changed();
        }
    });
}

void ConfigClient::submit(const QString &value)
{
    const auto state = m_operation.value(u"state"_s).toString();
    if ((state != u"input"_s && state != u"authorize"_s) || m_mutating)
        return;
    auto secret = value.toUtf8();
    int descriptors[2];
    if (secret.isEmpty() || secret.size() > maxInput || pipe2(descriptors, O_CLOEXEC | O_NONBLOCK) != 0) {
        secret.fill('\0');
        m_error = u"invalid_input"_s;
        emit changed();
        return;
    }
    const auto size = secret.size();
    const auto pipeCapacity = fcntl(descriptors[1], F_GETPIPE_SZ);
    const bool hasCapacity = pipeCapacity >= size || fcntl(descriptors[1], F_SETPIPE_SZ, int(size)) >= size;
    const auto written = hasCapacity ? write(descriptors[1], secret.constData(), size) : -1;
    ::close(descriptors[1]);
    secret.fill('\0');
    QDBusUnixFileDescriptor input;
    input.giveFileDescriptor(descriptors[0]);
    if (written != size || !m_bus->connectionCapabilities().testFlag(QDBusConnection::UnixFileDescriptorPassing)) {
        m_error = u"input_unavailable"_s;
        emit changed();
        return;
    }
    m_error.clear();
    mutate(u"SubmitInput"_s, {m_operation.value(u"id"_s), QVariant::fromValue(input)}, true);
}

void ConfigClient::cancel()
{
    if (!activeOperation() || m_mutating)
        return;
    m_error.clear();
    mutate(u"CancelOperation"_s, {m_operation.value(u"id"_s)}, true);
}

void ConfigClient::authorize()
{
    if (m_operation.value(u"state"_s).toString() != u"authorize"_s)
        return;
    const QUrl url(m_operation.value(u"url"_s).toString(), QUrl::StrictMode);
    if (!url.isValid() || url.scheme() != u"https"_s || m_authorizationHost.isEmpty() ||
        url.host() != m_authorizationHost || !url.userInfo().isEmpty()
        || !QDesktopServices::openUrl(url)) {
        m_error = u"browser_failed"_s;
        emit changed();
    }
}
