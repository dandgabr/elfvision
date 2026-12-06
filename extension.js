import Gio from 'gi://Gio';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {createPanelModel} from './lib/core/panelClient.js';
import {exportViewOnlyPanel} from './lib/services/panelGuard.js';
import {busIdentity, refreshPortableIdentity, reconnectDelay, watchPortableIdentity} from './lib/services/portableBus.js';
import {openPortableProfile} from './lib/services/portableProfile.js';
import {ThemeManager} from './lib/services/themeManager.js';
import {ThemeTemplateSnapshot} from './lib/services/themeFiles.js';
import GaqIndicator from './lib/ui/indicator.js';
import {AlertNotifier} from './lib/ui/notifier.js';
import {bindLogLevel, diag, setLogProcess} from './lib/services/diagnostics.js';

const BOX_INDEX = {left: 1, center: 0, right: 0};

export default class ElfvisionGnomeExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._handlers = [];
        setLogProcess('shell');
        this._unbindLogLevel = bindLogLevel(this._settings);
        diag.log('ext.enabled');
        this._themeTemplateSnapshot ??= new ThemeTemplateSnapshot();
        this._themes = new ThemeManager({extensionPath: this.path, settings: this._settings,
            templateSnapshot: this._themeTemplateSnapshot});
        try {
            this._themes.enable();
            this._unexportMarker = exportViewOnlyPanel();
            this._notifier = new AlertNotifier({extension: this, settings: this._settings,
                openPopup: () => this._indicator?.menu.open()});
            this._connectClient();
        } catch (error) {
            this.disable();
            throw error;
        }
        this._handlers.push(
            this._settings.connect('changed::position', () => this._createIndicator()),
            this._settings.connect('changed::data-source', () => this._connectClient()),
            this._settings.connect('changed::test-notification', () => this._notifier.show({kind: 'test'})),
        );
        const refreshFontMap = () => {
            const revision = this._settings.get_int('font-refresh-request');
            let status = 'failed';
            try { status = this._themes.refreshFonts() ? 'available' : 'missing'; } catch (_error) { /* keep failure status */ }
            this._settings.set_string('font-refresh-status', status);
            this._settings.set_int('font-refresh-ack', revision);
        };
        this._handlers.push(this._settings.connect('changed::font-refresh-request', refreshFontMap));
        if (this._settings.get_int('font-refresh-request') !== this._settings.get_int('font-refresh-ack'))
            refreshFontMap();
    }

    _connectClient() {
        this._cancel?.cancel();
        this._controller?.close();
        this._notifier.clear();
        const demo = this._settings.get_string('data-source') === 'demo';
        const cancel = this._cancel = new Gio.Cancellable();
        let identity;
        const model = this._controller = createPanelModel({
            refresh: () => refreshPortableIdentity(identity, cancel),
            notify: event => {
                if (this._settings.get_boolean('notifications-enabled'))
                    this._notifier.show({...event, providerId: event.connector, portable: true});
            },
        });
        this._createIndicator();
        (async () => {
            try {
                while (!cancel.is_cancelled()) {
                    try {
                        identity = await busIdentity(demo);
                        break;
                    } catch (error) {
                        if (error.code !== 'profile_missing')
                            throw error;
                        model.observe({error: 'profile_missing'});
                        await reconnectDelay(cancel);
                    }
                }
                if (cancel.is_cancelled())
                    return;
                let needsLabels = !demo;
                let labelGeneration = 0;
                await watchPortableIdentity(identity, {cancellable: cancel, observe: value => {
                    model.observe(value);
                    if (value.error) {
                        needsLabels = !demo;
                        labelGeneration++;
                    } else if (needsLabels) {
                        needsLabels = false;
                        const generation = ++labelGeneration;
                        openPortableProfile().load().then(profile => {
                            if (generation === labelGeneration && profile?.id === identity.profile)
                                model.setLabels(profile.connectors);
                        }).catch(() => {});
                    }
                }});
            } catch {
                model.observe({error: 'ipc_unavailable'});
            }
        })();
    }

    _createIndicator() {
        this._indicator?.destroy();
        const position = this._settings.get_string('position');
        this._indicator = new GaqIndicator(this, this._settings, position, this._controller);
        Main.panel.addToStatusArea(this.uuid, this._indicator, BOX_INDEX[position], position);
    }

    disable() {
        diag.log('ext.disabled');
        this._unexportMarker?.();
        this._unexportMarker = null;
        this._cancel?.cancel();
        this._cancel = null;
        this._controller?.close();
        this._controller = null;
        this._indicator?.destroy();
        this._indicator = null;
        this._notifier?.destroy();
        this._notifier = null;
        for (const handler of this._handlers ?? [])
            this._settings.disconnect(handler);
        this._handlers = [];
        this._unbindLogLevel?.();
        this._unbindLogLevel = null;
        this._themes?.disable();
        this._themes = null;
        this._settings = null;
    }
}
