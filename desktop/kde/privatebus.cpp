#include "privatebus.h"

#include <QFile>
#include <QRegularExpression>

#include <sys/stat.h>
#include <unistd.h>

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
