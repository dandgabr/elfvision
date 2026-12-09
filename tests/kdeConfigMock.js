import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GioUnix from 'gi://GioUnix';

const NAME = 'io.github.dandgabr.Elfvision.Config1';
const PATH = '/io/github/dandgabr/Elfvision/Config1';
const specification = `<node><interface name="${NAME}">
<method name="GetCapabilities"><arg type="s" direction="out"/></method>
<method name="GetConfiguration"><arg type="s" direction="out"/></method>
<method name="ApplyChanges"><arg type="s" direction="in"/><arg type="s" direction="out"/></method>
<method name="BeginOperation"><arg type="s" direction="in"/><arg type="s" direction="out"/></method>
<method name="GetOperation"><arg type="s" direction="in"/><arg type="s" direction="out"/></method>
<method name="CancelOperation"><arg type="s" direction="in"/><arg type="s" direction="out"/></method>
<method name="SubmitInput"><arg type="s" direction="in"/><arg type="h" direction="in"/><arg type="s" direction="out"/></method>
</interface></node>`;

let revision = 7;
let operation;
const profile = '12345678-1234-1234-1234-123456789abc';
const result = payload => JSON.stringify({schemaVersion: 1, ...payload});
const invalid = result({error: 'invalid_test_request'});
const config = () => result({profile, revision, mode: null, providers: [], connectors: []});
const service = Gio.DBusExportedObject.wrapJSObject(specification, {
    GetCapabilities() {
        return result({input: true, monitor: true});
    },
    GetConfiguration: config,
    ApplyChanges(payload) {
        const request = JSON.parse(payload);
        if (request.action === 'remove-all' && revision === 8)
            return request.revision === 7 && request.confirm === true ? result({error: 'stale_revision'}) : invalid;
        if (revision !== 7 || request.revision !== 7 || request.action !== 'rename' || request.label !== 'Changed')
            return invalid;
        revision++;
        return config();
    },
    BeginOperationAsync([payload], invocation) {
        const request = JSON.parse(payload);
        const reply = value => invocation.return_value(new GLib.Variant('(s)', [value]));
        if (request.action === 'late') {
            const sender = invocation.get_sender();
            const bus = invocation.get_connection();
            bus.signal_subscribe('org.freedesktop.DBus', 'org.freedesktop.DBus', 'NameOwnerChanged',
                '/org/freedesktop/DBus', sender, Gio.DBusSignalFlags.NONE,
                (_bus, _sender, _path, _iface, _member, parameters) => {
                    const [, previous, current] = parameters.deep_unpack();
                    if (previous === sender && !current)
                        GLib.file_set_contents(GLib.build_filenamev([GLib.get_user_runtime_dir(), 'late-sender-lost']), '');
                });
            GLib.file_set_contents(GLib.build_filenamev([GLib.get_user_runtime_dir(), 'late-sender-ready']), '');
            GLib.timeout_add(GLib.PRIORITY_DEFAULT, 350, () => {
                reply(result({id: 'late', state: 'input', kind: 'key'}));
                return GLib.SOURCE_REMOVE;
            });
            return;
        }
        if (request.action !== 'key' || request.revision !== 8) {
            reply(invalid);
            return;
        }
        operation = {id: operation ? 'second' : 'first', state: 'input', kind: 'key'};
        reply(result(operation));
    },
    GetOperation(id) {
        return operation?.id === id ? result(operation) : invalid;
    },
    CancelOperation(id) {
        if (id !== 'second')
            return invalid;
        operation.state = 'cancelled';
        GLib.file_set_contents(GLib.build_filenamev([GLib.get_user_runtime_dir(), 'cancelled']), '');
        return result(operation);
    },
    SubmitInputAsync([id, index], invocation) {
        const fd = invocation.get_message().get_unix_fd_list().get(index);
        const stream = new GioUnix.InputStream({fd, close_fd: true});
        const bytes = stream.read_bytes(8192, null).get_data();
        const value = new TextDecoder().decode(bytes);
        const eof = stream.read_bytes(1, null).get_size() === 0;
        stream.close(null);
        if (id === 'first' && eof && value === 'x'.repeat(8192))
            operation.state = 'succeeded';
        invocation.return_value(new GLib.Variant('(s)', [operation.state === 'succeeded' ? result(operation) : invalid]));
    },
});
const loop = new GLib.MainLoop(null, false);
Gio.bus_own_name(Gio.BusType.SESSION, NAME, Gio.BusNameOwnerFlags.NONE,
    connection => service.export(connection, PATH), null, () => loop.quit());
loop.run();
