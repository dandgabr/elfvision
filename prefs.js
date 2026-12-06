import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import {openPortableProfile} from './lib/services/portableProfile.js';
import {createDemoProviders} from './lib/providers/demo.js';
import {scanThemes} from './lib/services/themeFiles.js';
import {buildAboutGroup} from './lib/prefs/about.js';
import {addPopupControls, popupPresentationPage} from './lib/prefs/popup.js';
import {addBarConnectorsRow} from './lib/prefs/barConnectors.js';
import {createSuggestedFontsGroup} from './lib/prefs/suggestedFonts.js';
import {builtinCatalog, selectedThemeName, themeDefaultIndicators, themePresentation} from './lib/prefs/themeCatalog.js';
import {bindLogLevel, setLogProcess} from './lib/services/diagnostics.js';
import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

/**
 * A combo row backed by a string setting whose values are `choices`.
 *
 * @param {Gio.Settings} settings
 * @param {string} key
 * @param {Array<[string, string]>} choices - [value, label] pairs
 * @param {string} title
 * @param {string} subtitle
 * @param {number[]} handlerIds - receives the id of the `changed` handler, so the
 *   caller can disconnect it when the window closes
 * @returns {Adw.ComboRow}
 */
function choiceRow(settings, key, choices, title, subtitle, handlerIds) {
    const row = new Adw.ComboRow({
        title,
        subtitle,
        model: Gtk.StringList.new(choices.map(([, label]) => label)),
    });
    const sync = () => {
        const index = choices.findIndex(([value]) => value === settings.get_string(key));
        if (index >= 0 && row.selected !== index)
            row.selected = index;
    };
    sync();
    row.connect('notify::selected', () => {
        const choice = choices[row.selected];
        // Only a change made here is written: following a reset must not give the key a user value.
        if (choice && settings.get_string(key) !== choice[0])
            settings.set_string(key, choice[0]);
    });
    // Follow outside changes (dconf, another window) while this window is open.
    handlerIds.push(settings.connect(`changed::${key}`, sync));
    return row;
}

/** A strip of four colors that sketches a theme. */
function swatchStrip(colors, label) {
    const area = new Gtk.DrawingArea({content_width: 76, content_height: 28, valign: Gtk.Align.CENTER});
    const outline = (cr, width, height, inset) => {
        const radius = 6 - inset;
        cr.newSubPath();
        cr.arc(width - 6, 6, radius, -Math.PI / 2, 0);
        cr.arc(width - 6, height - 6, radius, 0, Math.PI / 2);
        cr.arc(6, height - 6, radius, Math.PI / 2, Math.PI);
        cr.arc(6, 6, radius, Math.PI, 3 * Math.PI / 2);
        cr.closePath();
    };
    area.set_draw_func((drawing, cr, width, height) => {
        outline(cr, width, height, 0);
        cr.clip();
        colors.forEach((hex, index) => {
            const color = new Gdk.RGBA();
            color.parse(hex);
            cr.setSourceRGBA(color.red, color.green, color.blue, 1);
            cr.rectangle(index * width / colors.length, 0, width / colors.length + 1, height);
            cr.fill();
        });
        // A thin edge keeps a strip close to the window color visible, light or dark.
        cr.resetClip();
        outline(cr, width, height, 0.5);
        const edge = Adw.StyleManager.get_default().dark ? 1 : 0;
        cr.setSourceRGBA(edge, edge, edge, edge ? 0.4 : 0.22);
        cr.setLineWidth(1);
        cr.stroke();
        cr.$dispose();
    });
    area.update_property([Gtk.AccessibleProperty.LABEL], [label]);
    return area;
}

/** An expander that lists theme folders that could not be loaded, or null. */
function rejectedRow(rejected, _) {
    if (rejected.length === 0)
        return null;
    const row = new Adw.ExpanderRow({
        title: _('Some themes could not be loaded'),
        icon_name: 'dialog-warning-symbolic',
    });
    for (const {id, problem} of rejected) {
        // Show the reason, never the full path.
        row.add_row(new Adw.ActionRow({
            title: GLib.markup_escape_text(id, -1),
            subtitle: GLib.markup_escape_text(problem.replace(/^.*theme\.json: /, ''), -1),
        }));
    }
    return row;
}

export default class ElfvisionGnomePreferences extends ExtensionPreferences {
    /** The theme picker: grouped rows with a color sketch of each theme. */
    _themePage(window, settings, _) {
        const {themes, rejected} = scanThemes(this.path);
        const catalog = builtinCatalog(_);
        const dark = (() => {
            const choice = settings.get_string('color-scheme');
            return choice === 'dark' || (choice === 'system' && Adw.StyleManager.get_default().dark);
        })();
        const current = settings.get_string('theme');

        const titles = [_('System'), ...catalog.groups, _('Your themes')];
        const groups = new Map(titles.map(title => [title, new Adw.PreferencesGroup({title})]));
        const used = new Set();
        for (const theme of themes) {
            const {group: groupTitle, name, description} = themePresentation(theme, _);
            const row = new Adw.ActionRow({
                title: GLib.markup_escape_text(name, -1),
                subtitle: GLib.markup_escape_text(description, -1),
                activatable: true,
            });
            row.add_prefix(swatchStrip(theme.swatches[dark ? 'dark' : 'light'], name));
            for (const {iconName, label} of themeDefaultIndicators(theme, _)) {
                const icon = new Gtk.Image({icon_name: iconName, pixel_size: 16,
                    valign: Gtk.Align.CENTER, tooltip_text: label, focusable: false});
                icon.update_property([Gtk.AccessibleProperty.LABEL], [label]);
                row.add_suffix(icon);
            }
            if (theme.id === current)
                row.add_suffix(new Gtk.Image({icon_name: 'object-select-symbolic', valign: Gtk.Align.CENTER}));
            row.connect('activated', () => {
                settings.set_string('theme', theme.id);
                window.pop_subpage();
            });
            groups.get(groupTitle)?.add(row);
            used.add(groupTitle);
        }

        const content = new Adw.PreferencesPage();
        const problems = rejectedRow(rejected, _);
        if (problems) {
            const warning = new Adw.PreferencesGroup();
            warning.add(problems);
            content.add(warning);
        }
        for (const title of titles) {
            if (used.has(title))
                content.add(groups.get(title));
        }
        const toolbar = new Adw.ToolbarView();
        toolbar.add_top_bar(new Adw.HeaderBar());
        toolbar.set_content(content);
        return new Adw.NavigationPage({title: _('Theme'), child: toolbar});
    }

    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        setLogProcess('prefs');
        const unbindLogLevel = bindLogLevel(settings);
        window.connect('close-request', () => { unbindLogLevel(); return false; });
        const _ = this.gettext.bind(this);
        const handlerIds = [];
        const initialTarget = settings.get_string('prefs-target');
        let liveConnectors = null;
        let registryGeneration = 0;
        const demoConnectors = createDemoProviders().map(provider => ({
            id: provider.id, providerId: provider.id, label: provider.name,
        }));
        const registry = demo => demo ? demoConnectors : liveConnectors;
        registry.subscribe = listener => {
            const generation = ++registryGeneration;
            let closed = false;
            const update = connectors => {
                if (!closed && generation === registryGeneration) {
                    liveConnectors = connectors;
                    listener();
                }
            };
            openPortableProfile().load().then(profile => update(profile?.connectors ?? []), () => update(null));
            return () => { closed = true; };
        };
        window.connect('close-request', () => {
            handlerIds.splice(0).forEach(id => settings.disconnect(id));
            return false;
        });

        const page = new Adw.PreferencesPage({
            title: _('General'),
            icon_name: 'preferences-system-symbolic',
        });

        const bar = new Adw.PreferencesGroup({title: _('Top bar')});
        const position = choiceRow(settings, 'position', [
            ['left', _('Left')],
            ['center', _('Center')],
            ['right', _('Right')],
        ], _('Position'), _('Where the quota items sit on the top bar.'), handlerIds);
        bar.add(position);

        const count = new Adw.SpinRow({
            title: _('Providers on the bar'),
            subtitle: _('Up to this many providers are shown (1 to 5), most critical first.'),
            adjustment: new Gtk.Adjustment({lower: 1, upper: 5, step_increment: 1, page_increment: 1}),
        });
        settings.bind('bar-count', count, 'value', 0);
        bar.add(count);
        addBarConnectorsRow({group: bar, window, settings, gettext: _, handlerIds, registry});

        const compact = choiceRow(settings, 'compact-mode', [
            ['auto', _('Automatic')],
            ['always', _('Always compact')],
            ['never', _('Never compact')],
        ], _('Compact mode'), _('Automatic: only when space runs out. Always: drops the % sign and the window suffix. Never: hides providers instead.'), handlerIds);
        bar.add(compact);

        const barMetric = choiceRow(settings, 'primary-metric-bar', [
            ['auto', _('Most used')],
            ['session', _('Session')],
            ['week', _('Week')],
        ], _('Main metric'), _('Which window the bar shows. If a service does not have it, the other one is shown.'), handlerIds);
        bar.add(barMetric);

        page.add(bar);

        const look = new Adw.PreferencesGroup({title: _('Colors and theme')});
        const scheme = choiceRow(settings, 'color-scheme', [
            ['system', _('Follow the system')],
            ['light', _('Light')],
            ['dark', _('Dark')],
        ], _('Light or dark'), _('Applies to the popup. The top bar always stays dark.'), handlerIds);
        look.add(scheme);

        const {themes: firstScan, rejected: firstRejected} = scanThemes(this.path);
        const themeRow = new Adw.ActionRow({
            title: _('Theme'),
            subtitle: _('Each theme has a light and a dark variant.'),
            activatable: true,
        });
        const themeLabel = new Gtk.Label({
            label: selectedThemeName(firstScan, settings.get_string('theme'), _),
            css_classes: ['dim-label'],
            ellipsize: 3,
            valign: Gtk.Align.CENTER,
        });
        themeRow.add_suffix(themeLabel);
        themeRow.add_suffix(new Gtk.Image({icon_name: 'go-next-symbolic'}));
        themeRow.connect('activated', () => window.push_subpage(this._themePage(window, settings, _)));
        handlerIds.push(settings.connect('changed::theme', () => {
            themeLabel.label = selectedThemeName(scanThemes(this.path).themes, settings.get_string('theme'), _);
        }));
        look.add(themeRow);

        const effects = choiceRow(settings, 'effects-mode', [
            ['off', _('Off')], ['subtle', _('Subtle')], ['full', _('Full')],
        ], _('Effects'), _('Off stops motion and decoration; material and transparency remain available. Subtle adds short transitions and static decoration. Full adds background motion where the theme supports it. System animation preferences take priority.'), handlerIds);
        look.add(effects);
        const transparency = new Adw.SwitchRow({
            title: _('Transparency'),
            subtitle: _('Allows translucent and glass backgrounds in compatible themes. Off keeps backgrounds opaque.'),
        });
        settings.bind('transparency-enabled', transparency, 'active', Gio.SettingsBindFlags.DEFAULT);
        look.add(transparency);
        const material = choiceRow(settings, 'effect-material', [
            ['theme', _('Follow the theme')], ['translucent', _('Translucent')],
            ['decorative-glass', _('Decorative glass')], ['frosted-glass', _('Frosted glass')],
        ], _('Material'), _('Applies only where the theme supports this material. Transparency off keeps the background opaque.'), handlerIds);
        look.add(material);

        const folder = GLib.build_filenamev([GLib.get_user_data_dir(), 'gnome-ai-quota', 'themes']);
        const folderRow = new Adw.ActionRow({
            title: _('Your themes'),
            use_markup: false,   // the path comes from the user's home directory
            subtitle: _('One folder per theme, with a theme.json inside: %s').format(folder),
        });
        const open = new Gtk.Button({
            label: _('Open folder'),
            valign: Gtk.Align.CENTER,
            tooltip_text: _('Open the themes folder'),
        });
        open.connect('clicked', () => {
            try {
                GLib.mkdir_with_parents(folder, 0o755);
                Gio.AppInfo.launch_default_for_uri(GLib.filename_to_uri(folder, null), null);
            } catch (_error) {
                window.add_toast(new Adw.Toast({title: _('Could not open the themes folder.')}));
            }
        });
        folderRow.add_suffix(open);
        look.add(folderRow);

        const problems = rejectedRow(firstRejected, _);
        if (problems)
            look.add(problems);
        page.add(look);
        const fonts = createSuggestedFontsGroup({window, gettext: _, settings, themes: firstScan});
        page.add(fonts.group);
        window.connect('close-request', () => { fonts.destroy(); return false; });

        const popup = new Adw.PreferencesGroup({title: _('Popup')});
        const clock = choiceRow(settings, 'clock-format', [
            ['system', _('Follow the system')],
            ['12h', _('12 hours')],
            ['24h', _('24 hours')],
        ], _('Clock'), _('How reset times are written.'), handlerIds);
        popup.add(clock);
        const reset = choiceRow(settings, 'reset-format', [
            ['long', _('1h 20min')],
            ['short', _('1h20')],
        ], _('Time until reset'), _('How the countdown to a reset is written.'), handlerIds);
        popup.add(reset);
        const popupMetric = choiceRow(settings, 'primary-metric-popup', [
            ['auto', _('Most used')],
            ['session', _('Session')],
            ['week', _('Week')],
        ], _('Main metric'), _('Which window the card headline shows. If a service does not have it, the other one is shown.'), handlerIds);
        popup.add(popupMetric);
        const autoOpen = new Adw.SwitchRow({
            title: _('Open cards that need attention'),
            subtitle: _('Cards in warning, critical or error states open on their own.'),
        });
        settings.bind('auto-open', autoOpen, 'active', 0);
        popup.add(autoOpen);
        addPopupControls({group: popup, window, settings, gettext: _, handlerIds, registry});
        page.add(popup);

        const advanced = new Adw.PreferencesGroup();
        const expander = new Adw.ExpanderRow({
            title: _('Advanced'),
            subtitle: _('Demo data, to try every state without an account.'),
        });
        const source = choiceRow(settings, 'data-source', [
            ['live', _('Real providers')],
            ['demo', _('Demo data (made up)')],
        ], _('Data source'), _('Demo data queries no account.'), handlerIds);
        expander.add_row(source);
        advanced.add(expander);
        page.add(advanced);

        const accountsPage = new Adw.PreferencesPage({title: _('Account setup'), icon_name: 'system-users-symbolic'});
        const accounts = new Adw.PreferencesGroup({title: _('Manage accounts in a terminal')});
        accounts.add(new Adw.ActionRow({title: _('Open the terminal interface'),
            subtitle: 'elfvision tui', use_markup: false}));
        accounts.add(new Adw.ActionRow({title: _('Start the local service'),
            subtitle: 'elfvision serve', use_markup: false}));
        accounts.add(new Adw.ActionRow({title: _('Start the Demo service'),
            subtitle: 'elfvision --demo serve', use_markup: false}));
        accountsPage.add(accounts);

        const notifications = new Adw.PreferencesGroup({title: _('Notifications'),
            description: _('Edit quota alert rules in the terminal interface.')});
        const display = new Adw.SwitchRow({title: _('Show desktop notifications')});
        settings.bind('notifications-enabled', display, 'active', Gio.SettingsBindFlags.DEFAULT);
        notifications.add(display);
        const test = new Adw.ActionRow({title: _('Send a test notification'), activatable: true});
        test.connect('activated', () => settings.set_int('test-notification', (settings.get_int('test-notification') + 1) % 2147483647));
        notifications.add(test);
        page.add(notifications);
        page.add(buildAboutGroup({window, settings, gettext: _, version: this.metadata['version-name'] ?? '',
            extensionPath: this.path, setup: () => window.set_visible_page(accountsPage)}));
        window.add(page);
        window.add(accountsPage);
        const showTarget = () => {
            const target = settings.get_string('prefs-target');
            if (!target)
                return;
            settings.set_string('prefs-target', '');
            if (target === 'popup') {
                window.set_visible_page(page);
                window.push_subpage(popupPresentationPage({window, settings, gettext: _, handlerIds, registry}));
            } else {
                window.set_visible_page(accountsPage);
            }
        };
        handlerIds.push(settings.connect('changed::prefs-target', showTarget));
        if (initialTarget)
            showTarget();
    }
}
