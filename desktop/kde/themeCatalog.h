#pragma once

#include <QObject>
#include <QPointer>
#include <QProcess>
#include <QQuickItem>
#include <QStringList>
#include <QTimer>
#include <QVariantList>
#include <QWindow>

class ThemeCatalog final : public QObject
{
    Q_OBJECT
    Q_PROPERTY(QVariantList entries READ entries NOTIFY catalogChanged)
    Q_PROPERTY(QVariantList rejected READ rejected NOTIFY catalogChanged)
    Q_PROPERTY(QVariantList suggested READ suggested NOTIFY catalogChanged)
    Q_PROPERTY(QStringList fontFamilies READ fontFamilies NOTIFY fontFamiliesChanged)
    Q_PROPERTY(QString status READ status NOTIFY statusChanged)
    Q_PROPERTY(bool installing READ installing NOTIFY statusChanged)
    Q_PROPERTY(bool frostedSupported READ frostedSupported NOTIFY frostedSupportedChanged)

public:
    explicit ThemeCatalog(QObject *parent = nullptr);
    ~ThemeCatalog() override;
    QVariantList entries() const { return m_entries; }
    QVariantList rejected() const { return m_rejected; }
    QVariantList suggested() const { return m_suggested; }
    QStringList fontFamilies() const { return m_fontFamilies; }
    QString status() const { return m_status; }
    bool installing() const { return m_operation == Operation::Fonts; }
    bool frostedSupported() const;
    Q_INVOKABLE bool ownsPopupFrame(QWindow *window) const;
    Q_INVOKABLE bool nativeFrosted(QWindow *window) const;
    Q_INVOKABLE void setPopupMaterial(QWindow *window, const QString &material);
    Q_INVOKABLE void refresh();
    Q_INVOKABLE bool openFolder();
    Q_INVOKABLE void installFonts(const QStringList &ids);

Q_SIGNALS:
    void catalogChanged();
    void fontFamiliesChanged();
    void statusChanged();
    void frostedSupportedChanged();

private:
    enum class Operation { Idle, Catalog, Fonts };
    void start(Operation operation, const QString &script, const QStringList &args = {});
    void finish(bool succeeded);
    void refreshFonts();
    void setStatus(const QString &status);
    void clearPopupMaterial();
    Q_SLOT void schedulePopupBlur();
    bool eventFilter(QObject *object, QEvent *event) override;

    QProcess m_process;
    QTimer m_timeout;
    QTimer m_popupBlurUpdate;
    QPointer<QWindow> m_popupWindow;
    QPointer<QQuickItem> m_popupFrame;
    qreal m_popupFrameOpacity = 1;
    QString m_popupMaterial;
    QByteArray m_output;
    Operation m_operation = Operation::Idle;
    QVariantList m_entries;
    QVariantList m_rejected;
    QVariantList m_suggested;
    QStringList m_fontFamilies;
    QString m_status;
};
