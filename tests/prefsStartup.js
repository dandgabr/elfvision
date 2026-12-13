// Full preferences integration with an isolated portable profile.
import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GioUnix from 'gi://GioUnix';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';
import System from 'system';
import {fmt} from '../lib/core/viewmodel.js';
import {scanThemes} from '../lib/services/themeFiles.js';
import {themeDefaultIndicators} from '../lib/prefs/themeCatalog.js';
import {iface as snapshotName, objectPath as snapshotPath, requestBusName} from '../lib/services/portableBus.js';

String.prototype.format = function (...args) { return fmt(String(this), ...args); };
Gio.Resource.load('/usr/share/gnome-shell/org.gnome.Shell.Extensions.src.gresource')._register();
const root = GLib.path_get_dirname(GLib.path_get_dirname(import.meta.url.replace('file://', '')));
const source = Gio.SettingsSchemaSource.new_from_directory(`${root}/schemas`, null, false);
const metadata = JSON.parse(new TextDecoder().decode(GLib.file_get_contents(`${root}/metadata.json`)[1]));
metadata.path = root;
metadata.dir = Gio.File.new_for_path(root);
const wait = () => new Promise(resolve => GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, () => { resolve(); return GLib.SOURCE_REMOVE; }));
const app = new Adw.Application({application_id: 'io.github.dandgabr.QuotaStartup', flags: Gio.ApplicationFlags.NON_UNIQUE});
let failed = false;
function walk(widget) {
    const result = [widget];
    for (let child = widget.get_first_child(); child; child = child.get_next_sibling()) result.push(...walk(child));
    return result;
}
function check(value, message) { if (!value) throw new Error(message); }
async function waitFor(find, message) {
    for (let attempt = 0; attempt < 12; attempt++) {
        const result = find();
        if (result)
            return result;
        await wait();
    }
    throw new Error(message);
}
const button = (widget, label) => walk(widget).find(w => w instanceof Gtk.Button && w.label === label);
app.connect('activate', () => {
    app.hold();
    (async () => {
        const {default: Preferences} = await import(`file://${root}/prefs.js`);
        const scratch = GLib.getenv('GAQ_TEST_SCRATCH');
        check(scratch && GLib.get_home_dir() === `${scratch}/home`, 'probe requires an isolated profile');
        const configName = 'io.github.dandgabr.Elfvision.Config1';
        const configPath = '/io/github/dandgabr/Elfvision/Config1';
        const bus = Gio.DBus.session;
        const releaseName = () => bus.call_sync('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus',
            'ReleaseName', new GLib.Variant('(s)', [configName]), null, Gio.DBusCallFlags.NONE, -1, null);
        const populateWindow = s => {
            const preferences = new Preferences(metadata);
            preferences.getSettings = () => s;
            preferences.gettext = x => x;
            const window = new Adw.PreferencesWindow({application: app, default_width: 640, default_height: 600});
            preferences.fillPreferencesWindow(window);
            window.present();
            return {preferences, window};
        };
        let submitted = '';
        let cancelled = false;
        let removeRevision;
        const state = {
            schemaVersion: 1, profile: 'fixture', revision: 1, mode: null,
            connectors: [{id: 'claude', providerId: 'claude', label: 'Synthetic portable connector',
                paused: false, credentialState: 'missing', credentialMode: 'extension'},
            {id: 'command-code', providerId: 'command-code', label: 'Synthetic API key account',
                paused: false, credentialState: 'credential_unbound', credentialMode: 'extension'}],
            providers: [{id: 'claude', name: 'Claude', auth: 'oauth-pkce', terms: false},
                {id: 'command-code', name: 'Command Code', auth: 'api-key', terms: false}],
            appearance: {colorScheme: 'system', clockFormat: 'system'}, appearanceConfigured: ['colorScheme'],
            demo: {connectors: [], connected: [], order: [], scenario: 'steady'},
        };
        const service = Gio.DBusExportedObject.wrapJSObject(`<node>
            <interface name="${configName}">
                <signal name="ConfigurationChanged"><arg type="s"/></signal>
                <method name="GetCapabilities"><arg type="s" direction="out"/></method>
                <method name="GetConfiguration"><arg type="s" direction="out"/></method>
                <method name="ApplyChanges"><arg type="s" direction="in"/><arg type="s" direction="out"/></method>
                <method name="BeginOperation"><arg type="s" direction="in"/><arg type="s" direction="out"/></method>
                <method name="CancelOperation"><arg type="s" direction="in"/><arg type="s" direction="out"/></method>
                <method name="SubmitInput">
                    <arg type="s" direction="in"/><arg type="h" direction="in"/><arg type="s" direction="out"/>
                </method>
            </interface>
        </node>`, {
            GetCapabilities: () => JSON.stringify({schemaVersion: 1, input: true, monitor: true}),
            GetConfiguration: () => JSON.stringify(state),
            BeginOperation: json => {
                const changes = JSON.parse(json);
                if (changes.action === 'remove-all') {
                    removeRevision = changes.revision;
                    if (removeRevision === state.revision)
                        state.connectors.length = 0;
                    return JSON.stringify({schemaVersion: 1, error: 'stale_revision'});
                }
                return JSON.stringify(changes.action === 'key' && changes.connector === 'command-code' &&
                    changes.revision === state.revision && !Object.hasOwn(changes, 'value')
                    ? {schemaVersion: 1, id: 'fixture-key', state: 'input', kind: 'key'}
                    : {schemaVersion: 1, error: 'invalid_input'});
            },
            CancelOperation: id => {
                cancelled = id === 'fixture-key';
                return JSON.stringify({schemaVersion: 1, id, state: 'cancelled'});
            },
            SubmitInputAsync: ([id, handle], invocation) => {
                const fds = invocation.get_message().get_unix_fd_list();
                check(id === 'fixture-key' && handle === 0 && fds.get_length() === 1, 'private input has one FD');
                const stream = new GioUnix.InputStream({fd: fds.get(handle), close_fd: true});
                const info = Gio.File.new_for_path(`/proc/self/fd/${stream.get_fd()}`).query_info(
                    'unix::mode', Gio.FileQueryInfoFlags.NONE, null);
                check((info.get_attribute_uint32('unix::mode') & 0o170000) === 0o010000, 'private input is a pipe');
                stream.read_bytes_async(128, GLib.PRIORITY_DEFAULT, null, (sender, result) => {
                    try {
                        submitted = new TextDecoder().decode(sender.read_bytes_finish(result).get_data());
                        invocation.return_value(new GLib.Variant('(s)', [JSON.stringify({
                            schemaVersion: 1, id, state: 'succeeded', result: {result: 'key'},
                        })]));
                    } finally {
                        stream.close(null);
                    }
                });
            },
            ApplyChanges: json => {
                const changes = JSON.parse(json);
                if (changes.action !== 'pause' || changes.connector !== 'claude' || changes.revision !== state.revision)
                    return JSON.stringify({schemaVersion: 1, error: 'invalid_input'});
                state.connectors[0].paused = true;
                state.revision++;
                return JSON.stringify(state);
            },
        });
        for (const mode of ['fresh', 'offline', 'accounts', 'popup', 'demo']) {
            if (mode === 'accounts') {
                service.export(bus, configPath);
                bus.call_sync('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus',
                    'RequestName', new GLib.Variant('(su)', [configName, 4]), null,
                    Gio.DBusCallFlags.NONE, -1, null);
            }
            const shared = mode === 'fresh' && GLib.getenv('GAQ_DEVKIT_PREFS') === '1';
            const s = Gio.Settings.new_full(source.lookup('org.gnome.shell.extensions.gnome-ai-quota', false), shared ? null : Gio.memory_settings_backend_new(), null);
            s.set_string('connectors', '{broken legacy metadata');
            s.set_string('clock-format', '24h');
            s.set_string('color-scheme', 'dark');
            if (mode === 'popup') s.set_string('prefs-target', 'popup');
            if (['offline', 'accounts'].includes(mode)) s.set_string('prefs-target', 'accounts');
            if (mode === 'demo') s.set_string('data-source', 'demo');
            const {preferences, window} = populateWindow(s);
            await wait();
            check(s.get_string('connectors') === '{broken legacy metadata', 'preferences rewrote the legacy profile');
            check(s.get_string('prefs-target') === '', 'target consumed');
            check(!walk(window).some(w => w instanceof Adw.NavigationPage && w.title === 'Welcome'), 'no legacy setup on startup');
            const clock = walk(window).find(w => w instanceof Adw.ComboRow && w.title === 'Clock');
            const scheme = walk(window).find(w => w instanceof Adw.ComboRow && w.title === 'Light or dark');
            check(clock.selected === 2 && s.get_string('clock-format') === '24h', 'unset appearance follows the existing local clock');
            if (shared) {
                const position = walk(window).find(w => w instanceof Adw.ComboRow && w.title === 'Position');
                check(position && s.get_string('position') === 'left', 'nested panel preferences read the same settings');
                position.selected = 2;
                check(s.get_string('position') === 'right', 'the position control updates the shared settings');
            }
            if (mode === 'offline') {
                check(!scheme.sensitive && !clock.sensitive && scheme.subtitle.includes('Configure'),
                    'offline appearance explains how to make changes');
                check(window.get_visible_page().title === 'Account setup', 'account target opens service configuration');
                check(walk(window.get_visible_page()).some(w => w instanceof Gtk.Button && w.label === 'Configure'),
                    'offline configuration offers an explicit launcher');
            }
            if (mode === 'accounts') {
                check(scheme.selected === 0 && clock.sensitive, 'explicit shared System wins over a local value');
                const pause = walk(window.get_visible_page()).find(w => w instanceof Gtk.Button && w.label === 'Pause');
                check(pause, 'online configuration displays connector actions');
                pause.emit('clicked');
                await wait();
                check(state.connectors[0].paused, 'preferences used the configuration service to pause a connector');
                button(window.get_visible_page(), 'Remove all').emit('clicked');
                const confirmation = window.get_visible_dialog();
                check(confirmation, 'bulk removal shows a confirmation');
                const beforeEdit = state.revision++;
                service.emit_signal('ConfigurationChanged', new GLib.Variant('(s)', [JSON.stringify({
                    profile: state.profile, revision: state.revision,
                })]));
                await wait();
                button(confirmation, 'Remove all').emit('clicked');
                await wait();
                check(removeRevision === beforeEdit && state.connectors.length === 2,
                    'confirming a stale removal does not affect the new revision');

                button(window.get_visible_page(), 'Remove all').emit('clicked');
                check(window.get_visible_dialog(), 'a new removal confirmation is open');
                releaseName();
                await waitFor(() => button(window.get_visible_page(), 'Configure'), 'preferences did not observe owner loss');
                check(!window.get_visible_dialog(), 'owner loss closes the pending removal confirmation');
                check(!scheme.sensitive && scheme.selected === 0, 'offline control retains the last shared value');
                scheme.selected = 1;
                check(scheme.selected === 0 && s.get_string('color-scheme') === 'dark', 'offline selection cannot become a transient edit');
                bus.call_sync('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus',
                    'RequestName', new GLib.Variant('(su)', [configName, 4]), null, Gio.DBusCallFlags.NONE, -1, null);
                await waitFor(() => button(window.get_visible_page(), 'Set API key'), 'preferences did not refresh after owner return');
                check(scheme.sensitive && scheme.selected === 0, 'reconnecting restores shared editing');

                const openKey = () => button(window.get_visible_page(), 'Set API key').emit('clicked');
                openKey();
                await wait();
                const prompt = window.get_visible_dialog();
                const entry = walk(prompt).find(w => w instanceof Gtk.PasswordEntry);
                check(entry, 'key input is masked');
                entry.text = 'synthetic-key-fixture';
                const submit = walk(prompt).find(w => w instanceof Gtk.Button && w.label === 'Submit');
                check(submit?.sensitive, 'private input is ready to submit');
                submit.emit('clicked');
                await wait();
                check(submitted === 'synthetic-key-fixture', 'the service received the secret through a pipe');
                check(entry.text === '', 'the key prompt cleared its input after submission');
                openKey();
                await wait();
            }
            if (mode === 'popup') {
                check(walk(window).some(w => w instanceof Adw.ActionRow && w.title === 'Synthetic portable connector'),
                    'deep link redraws when portable connectors finish loading');
            }
            if (mode === 'demo') {
                const themePage = preferences._themePage(window, s, text => text);
                window.push_subpage(themePage); await wait();
                const catalog = scanThemes(root).themes;
                const icons = walk(themePage).filter(w => w instanceof Gtk.Image);
                const expected = catalog.flatMap(theme => themeDefaultIndicators(theme, text => text));
                for (const {iconName, label} of expected)
                    check(icons.some(w => w.icon_name === iconName && w.tooltip_text === label),
                        `native theme picker: default background tooltip ${label}`);
                check(icons.filter(w => ['view-reveal-symbolic', 'starred-symbolic'].includes(w.icon_name)).length === expected.length,
                    'native theme picker: no icons for merely compatible materials or interaction-only themes');
                check(icons.some(w => w.tooltip_text?.includes('Falling leaves')),
                    'native theme picker: describes falling leaves');
                check(icons.some(w => w.tooltip_text === 'Default transparency: frosted glass with background blur.'),
                    'native theme picker: describes the frosted default material');
                window.pop_subpage(); await wait();
            }
            window.close();
            await wait();
            if (mode === 'accounts')
                check(cancelled, 'closing preferences cancels its operation');

        }
        service.unexport();
        releaseName();
        if (GLib.getenv('GAQ_SMOKE_MODE')) {
            const {watchPanelTelemetry} = await import('../lib/services/panelTelemetry.js');
            const id = '10000000-0000-4000-8000-000000000001';
            const name = `${snapshotName}.p${id.replaceAll('-', '')}`;
            const profileDirectory = `${GLib.get_user_config_dir()}/elfvision`;
            GLib.mkdir_with_parents(profileDirectory, 0o700);
            const profileFile = Gio.File.new_for_path(`${profileDirectory}/profile.json`);
            check(!profileFile.query_exists(null), 'legacy snapshot probe requires a fresh profile');
            const [ok, xml] = GLib.file_get_contents(`${root}/docs/contracts/elfvision1.xml`);
            check(ok, 'legacy snapshot contract available');
            const snapshot = {schemaVersion: 1, profile: id, mode: 'live', revision: 1, connectors: []};
            const telemetry = Gio.DBusExportedObject.wrapJSObject(new TextDecoder().decode(xml), {
                GetSnapshot: () => JSON.stringify(snapshot),
            });
            telemetry.export(bus, snapshotPath);
            check(requestBusName(bus, 'RequestName', name) === 1, 'acquired legacy telemetry name');
            const cancel = new Gio.Cancellable();
            let observed, labels;
            const watching = watchPanelTelemetry({demo: false, configuration: null, cancellable: cancel,
                observe: value => { observed = value; }, setIdentity: () => {}, setLabels: value => { labels = value; }});
            try {
                await waitFor(() => observed?.error === 'profile_missing', 'missing legacy profile was not reported');
                profileFile.replace_contents(JSON.stringify({version: 1, id, connectors: [
                    {id: 'codex', providerId: 'codex', label: 'Legacy label', username: ''},
                ]}), null, false, Gio.FileCreateFlags.PRIVATE, null);
                await waitFor(() => observed?.profile === id, 'legacy Snapshot v1 did not connect without Config1');
                check(labels?.[0]?.label === 'Legacy label', 'legacy connector labels reached the panel');
                requestBusName(bus, 'ReleaseName', name);
                await waitFor(() => observed?.error === 'service_absent', 'legacy telemetry loss was not reported');
                profileFile.replace_contents(JSON.stringify({version: 1, id, connectors: [
                    {id: 'codex', providerId: 'codex', label: 'Updated legacy label', username: ''},
                ]}), null, false, Gio.FileCreateFlags.PRIVATE, null);
                check(requestBusName(bus, 'RequestName', name) === 1, 'legacy telemetry restarted');
                await waitFor(() => labels?.[0]?.label === 'Updated legacy label',
                    'legacy labels were not reloaded after the telemetry restart');
                cancel.cancel();
                await watching;
                const brokerCancel = new Gio.Cancellable();
                let brokerResult;
                const brokerWatch = watchPanelTelemetry({demo: false, configuration: {profile: null},
                    cancellable: brokerCancel, observe: value => { brokerResult = value; },
                    setIdentity: () => {}, setLabels: () => {}});
                try {
                    await waitFor(() => brokerResult, 'an available broker with no profile did not report its state');
                    check(brokerResult.error === 'profile_missing', 'an available broker takes precedence over a legacy profile');
                } finally {
                    brokerCancel.cancel();
                    await brokerWatch;
                }
            } finally {
                cancel.cancel();
                await watching;
                if (profileFile.query_exists(null)) profileFile.delete(null);
                requestBusName(bus, 'ReleaseName', name);
                telemetry.unexport();
            }
        }
        if (GLib.getenv('GAQ_SMOKE_MODE')) {
            const s = Gio.Settings.new_full(source.lookup('org.gnome.shell.extensions.gnome-ai-quota', false),
                Gio.memory_settings_backend_new(), null);
            const latest = () => {
                const reply = bus.call_sync(configName, configPath, configName, 'GetConfiguration', null,
                    new GLib.VariantType('(s)'), Gio.DBusCallFlags.NO_AUTO_START, 2000, null);
                return JSON.parse(reply.deep_unpack()[0]);
            };
            s.set_string('prefs-target', 'accounts');
            const {window} = populateWindow(s);
            const accountPage = window.get_visible_page();
            button(accountPage, 'Configure').emit('clicked');
            const create = await waitFor(() => button(accountPage, 'Create profile'), 'Configure did not start the local service');
            create.emit('clicked');
            const startup = await waitFor(() => walk(accountPage).find(w => w instanceof Adw.SwitchRow &&
                w.title === 'Start Live monitoring at login'), 'the Live startup preference did not appear');
            check(startup.active, 'automatic Live defaults to on');
            startup.active = false;
            await waitFor(() => latest().autoStartLive === false, 'disabling automatic Live was not saved');
            await waitFor(() => walk(accountPage).some(w => w instanceof Adw.SwitchRow && w !== startup &&
                w.title === 'Start Live monitoring at login' && !w.active),
            'the saved startup preference did not reach the Accounts page');
            const modeSelector = await waitFor(() => walk(accountPage).find(w => w instanceof Adw.ComboRow &&
                w.title === 'Accounts to manage'), 'the new profile did not reach the Accounts page');
            check(latest().profile, 'the account page initialized a real isolated profile');
            button(accountPage, 'Add account').emit('clicked');
            const liveDialog = window.get_visible_dialog();
            const livePicker = walk(liveDialog).find(w => w instanceof Gtk.DropDown);
            const index = Array.from({length: livePicker.model.get_n_items()}, (_, i) => livePicker.model.get_string(i))
                .indexOf('Anthropic API');
            check(index >= 0, 'the picker includes Anthropic API');
            livePicker.selected = index;
            button(liveDialog, 'Add').emit('clicked');
            const apiGuide = await waitFor(() => {
                const guide = window.get_visible_dialog();
                return guide?.heading === 'Get an API key for Anthropic API' ? guide : null;
            }, 'adding Anthropic did not open its credential guide');
            const links = walk(apiGuide).filter(w => w instanceof Gtk.LinkButton).map(w => w.uri);
            check(links[0] === 'https://platform.claude.com/settings/organization' &&
                links[1] === 'https://platform.claude.com/keys/admin-keys', 'organization prerequisite precedes Admin keys');
            check(!walk(apiGuide).some(w => w instanceof Gtk.PasswordEntry), 'no credential input while reading the guide');
            button(apiGuide, 'Cancel').emit('clicked');
            check(latest().connectors.length === 0, 'cancelling the guide does not add a connector');
            modeSelector.selected = 1;
            const beforeAdd = new Set(latest().demo.connectors.map(entry => entry.id));
            button(accountPage, 'Add account').emit('clicked');
            const dialog = window.get_visible_dialog();
            check(dialog, 'add account opens the provider picker');
            button(dialog, 'Add').emit('clicked');
            const newConnector = await waitFor(() => latest().demo.connectors.find(entry => !beforeAdd.has(entry.id)),
                'the demo account was not created');
            const findDemoRow = () => walk(accountPage).filter(w => w instanceof Adw.ExpanderRow &&
                w.title === newConnector.label).at(-1);
            const connect = await waitFor(() => {
                const row = findDemoRow();
                return row && button(row, 'Connect demo account');
            }, 'the demo account cannot be connected in Preferences');
            connect.emit('clicked');
            await waitFor(() => {
                const row = findDemoRow();
                return row && button(row, 'Disconnect demo account');
            }, 'the Demo connection did not reach the preferences window');
            check(latest().demo.connected.includes(newConnector.id), 'the Demo account was connected');
            check(latest().connectors.length === 0, 'the real broker stores the Demo connection independently from Live');

            const alertsPage = walk(window).find(w => w instanceof Adw.PreferencesPage && w.title === 'Alerts');
            window.set_visible_page(alertsPage);
            const findTerminalAlerts = () => walk(alertsPage).find(w => w instanceof Adw.SwitchRow && w.title === 'Publish monitor alerts');
            const terminalAlerts = findTerminalAlerts();
            terminalAlerts.active = false;
            const externalResult = bus.call_sync(configName, configPath, configName, 'ApplyChanges', new GLib.Variant('(s)', [JSON.stringify({
                action: 'alerts', revision: latest().revision, value: {alertRules: {hysteresis: 4}},
            })]), new GLib.VariantType('(s)'), Gio.DBusCallFlags.NO_AUTO_START, 2000, null);
            check(JSON.parse(externalResult.deep_unpack()[0]).alertRules.hysteresis === 4, 'external alert edit committed');
            await wait();
            check(findTerminalAlerts() === terminalAlerts && terminalAlerts.active === false, 'an external alert edit preserves the GTK draft');
            button(alertsPage, 'Save alert rules').emit('clicked');
            await wait();
            check(latest().terminalAlerts === true && latest().alertRules.hysteresis === 4, 'a stale alert draft does not overwrite the newer rules');
            button(alertsPage, 'Reload alert rules').emit('clicked');
            const refreshedAlerts = findTerminalAlerts();
            check(refreshedAlerts.active === true, 'reloading restores the latest alert rules');
            refreshedAlerts.active = false;
            button(alertsPage, 'Save alert rules').emit('clicked');
            await waitFor(() => {
                const saved = findTerminalAlerts();
                return saved && saved !== refreshedAlerts && saved.active === false;
            }, 'the saved alert rules did not reach the window after the Demo edits');
            check(latest().terminalAlerts === false, 'the new alert rules reached the service');
            window.set_visible_page(accountPage);
            const demoStartup = walk(accountPage).find(w => w instanceof Adw.ActionRow && w.title === 'Start Demo monitor');
            demoStartup.activatable_widget.emit('clicked');
            await waitFor(() => button(accountPage, 'Stop monitor'), 'the Demo monitor did not start');
            check(latest().mode === 'demo', 'GNOME started the Demo monitor via the broker');
            const switchToLive = button(accountPage, 'Switch to Live');
            check(switchToLive, 'GNOME offers a direct switch from Demo to Live');
            switchToLive.emit('clicked');
            await waitFor(() => button(accountPage, 'Switch to Demo'), 'Live monitor controls did not arrive');
            check(latest().mode === 'live', 'GNOME switched directly to Live');
            button(accountPage, 'Remove all').emit('clicked');
            button(window.get_visible_dialog(), 'Remove all').emit('clicked');
            await waitFor(() => latest().demo.connectors.length === 0, 'GNOME did not remove Demo accounts');
            const stop = await waitFor(() => button(accountPage, 'Stop monitor'), 'Live monitor controls did not arrive');
            stop.emit('clicked');
            await waitFor(() => !button(accountPage, 'Stop monitor'), 'the monitor did not stop');
            check(latest().mode === null, 'GNOME stopped the Demo monitor via the broker');
            window.close();
        }
        print('PASS preferences startup, offline setup, service-backed accounts and popup registry, and theme picker');
    })().catch(error => { failed = true; printerr(`${error.message}\n${error.stack}`); }).finally(() => { app.release(); app.quit(); });
});
app.run([]);
System.exit(failed ? 1 : 0);
