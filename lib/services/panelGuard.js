import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const shell = 'org.gnome.Shell';
const shellPath = '/org/gnome/Shell';
const daemon = 'org.freedesktop.DBus';
const daemonPath = '/org/freedesktop/DBus';
const markerInterface = 'io.github.dandgabr.Elfvision.Panel';
const markerPath = '/io/github/dandgabr/Elfvision/Panel';
const uuid = 'gnome-ai-quota@dandgabr.github.io';
const xml = `<node><interface name="${markerInterface}"><method name="IsViewOnly">
    <arg type="b" direction="out"/></method></interface></node>`;

export function exportViewOnlyPanel(bus = Gio.DBus.session) {
    const marker = Gio.DBusExportedObject.wrapJSObject(xml, {IsViewOnly: () => true});
    marker.export(bus, markerPath);
    return () => marker.unexport();
}

export async function assertShellViewOnly(call) {
    const ownerOfShell = async () => {
        try {
            return (await call(daemon, daemonPath, daemon, 'GetNameOwner', new GLib.Variant('(s)', [shell]), '(s)'))[0];
        } catch (error) {
            if (Gio.DBusError.get_remote_error(error) === `${daemon}.Error.NameHasNoOwner`)
                return null;
            throw error;
        }
    };
    const owner = await ownerOfShell();
    if (!owner)
        return;
    try {
        const [info] = await call(owner, shellPath, `${shell}.Extensions`, 'GetExtensionInfo',
            new GLib.Variant('(s)', [uuid]), '(a{sv})');
        const active = info.enabled?.deep_unpack() === true || info.state?.deep_unpack() === 1;
        const missing = Object.keys(info).length === 0;
        const disabled = info.enabled?.deep_unpack() === false ||
            [2, 3, 4, 5, 6, 99].includes(info.state?.deep_unpack());
        const allowed = active
            ? (await call(owner, markerPath, markerInterface, 'IsViewOnly', null, '(b)'))[0] === true
            : missing || disabled;
        if (allowed && await ownerOfShell() === owner)
            return;
    } catch {
        // Unknown state or a missing marker cannot establish that Live is safe.
    }
    throw Object.assign(new Error('An active GNOME extension may still collect quotas'), {code: 'legacy_active'});
}
