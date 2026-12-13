import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

export function action(group, title, onActivate, {label = title, subtitle = '', style = null} = {}) {
    const row = new Adw.ActionRow({title, subtitle, use_markup: false});
    const button = new Gtk.Button({label, valign: Gtk.Align.CENTER});
    if (style)
        button.add_css_class(style);
    row.add_suffix(button);
    row.set_activatable_widget(button);
    button.connect('clicked', onActivate);
    if (group instanceof Adw.ExpanderRow)
        group.add_row(row);
    else
        group.add(row);
    return row;
}

export function choice(title, pairs, selected) {
    return new Adw.ComboRow({
        title,
        model: Gtk.StringList.new(pairs.map(([, label]) => label)),
        selected: Math.max(0, pairs.findIndex(([value]) => value === selected)),
    });
}

export function wait(milliseconds) {
    return new Promise(resolve => GLib.timeout_add(GLib.PRIORITY_DEFAULT, milliseconds, () => {
        resolve();
        return GLib.SOURCE_REMOVE;
    }));
}

export function configurationDialogs(window, _) {
    const dialogs = new Set();
    let closed = false;

    const ask = (heading, body, label, child,
        {destructive = false, allowEmpty = false, entry, valid = () => true, read = () => true} = {}) =>
        new Promise(resolve => {
            if (closed) {
                resolve(null);
                return;
            }
            const dialog = new Adw.AlertDialog({heading, body, close_response: 'cancel', default_response: 'cancel'});
            if (child)
                dialog.set_extra_child(child);
            dialog.add_response('cancel', _('Cancel'));
            dialog.add_response('accept', label);
            const appearance = destructive ? Adw.ResponseAppearance.DESTRUCTIVE : Adw.ResponseAppearance.SUGGESTED;
            dialog.set_response_appearance('accept', appearance);
            if (entry) {
                entry.activates_default = true;
                const sync = () => {
                    const value = entry.text.trim();
                    const enabled = value ? valid(value) : allowEmpty;
                    dialog.set_response_enabled('accept', enabled);
                    dialog.set_default_response(enabled ? 'accept' : 'cancel');
                };
                entry.connect('changed', sync);
                sync();
            }
            dialogs.add(dialog);
            dialog.connect('response', (_dialog, answer) => {
                dialogs.delete(dialog);
                const result = answer === 'accept' ? read() : null;
                if (entry)
                    entry.text = '';
                resolve(result);
            });
            dialog.present(window);
        });

    function stepsBox(steps) {
        const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 8});
        for (const [index, step] of steps.entries()) {
            box.append(new Gtk.Label({label: `${index + 1}. ${step.text}`, wrap: true, xalign: 0}));
            if (step.url)
                box.append(new Gtk.LinkButton({label: step.label, uri: step.url, halign: Gtk.Align.START}));
        }
        return box;
    }

    function dismiss() {
        for (const dialog of dialogs)
            dialog.force_close();
        dialogs.clear();
    }

    return {
        confirm(heading, body, label, destructive = false) {
            return ask(heading, body, label, null, {destructive});
        },
        guide(heading, steps) {
            return ask(heading, '', _('Continue'), stepsBox(steps));
        },
        input(heading, body, label, {secret = false, text = '', allowEmpty = false, valid, steps = []} = {}) {
            const entry = secret ? new Gtk.PasswordEntry() : new Gtk.Entry({text, max_length: 120});
            entry.update_property([Gtk.AccessibleProperty.LABEL], [heading]);
            const child = steps.length ? stepsBox(steps) : entry;
            if (steps.length)
                child.append(entry);
            return ask(heading, body, label, child, {allowEmpty, entry, valid, read: () => entry.text.trim()});
        },
        choose(heading, body, label, options) {
            const selection = new Gtk.DropDown({model: Gtk.StringList.new(options.map(([, value]) => value))});
            selection.update_property([Gtk.AccessibleProperty.LABEL], [heading]);
            return ask(heading, body, label, selection, {read: () => options[selection.selected]?.[0] ?? null});
        },
        dismiss,
        close() {
            closed = true;
            dismiss();
        },
    };
}

export function launchConfiguration(path) {
    const entrypoint = GLib.build_filenamev([path, 'tools', 'elfvision.js']);
    const bundled = GLib.file_test(entrypoint, GLib.FileTest.IS_REGULAR);
    const executable = GLib.find_program_in_path(bundled ? 'gjs' : 'elfvision');
    if (!executable)
        return null;
    const command = bundled ? [executable, '-m', entrypoint] : [executable];
    return Gio.Subprocess.new([...command, 'configure-service'],
        Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE);
}
