import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {iface, objectPath} from '../lib/services/portableBus.js';
import {onTermination} from '../lib/services/termination.js';

const name = `${iface}.p${'0'.repeat(32)}`;
const [, bytes] = Gio.File.new_for_path('docs/contracts/elfvision1.xml').load_contents(null);
const xml = new TextDecoder().decode(bytes);
const bus = Gio.DBus.session;
let exported;
let answered = 0;
exported = Gio.DBusExportedObject.wrapJSObject(xml, {
    GetSnapshotAsync(_parameters, invocation) {
        const revision = ++answered === 1 ? 1 : 2;
        const snapshot = {schemaVersion: 1, profile: 'default', mode: 'demo', revision, connectors: []};
        const reply = () => invocation.return_value(new GLib.Variant('(s)', [JSON.stringify(snapshot)]));
        if (revision === 1) {
            exported.emit_signal('Changed', new GLib.Variant('(u)', [2]));
            GLib.timeout_add(GLib.PRIORITY_DEFAULT, 100, () => {
                reply();
                return GLib.SOURCE_REMOVE;
            });
        } else {
            reply();
        }
    },
});
exported.export(bus, objectPath);
const daemon = 'org.freedesktop.DBus';
const claim = bus.call_sync(daemon, '/org/freedesktop/DBus', daemon, 'RequestName',
    new GLib.Variant('(su)', [name, 4]), new GLib.VariantType('(u)'), Gio.DBusCallFlags.NO_AUTO_START, 3000, null)
    .deep_unpack()[0];
if (claim !== 1)
    throw new Error('Could not acquire fixture name');

let stop;
await new Promise(resolve => {
    stop = onTermination(resolve);
    print('READY');
});
stop();
exported.unexport();
