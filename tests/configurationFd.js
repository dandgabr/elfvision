import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {privateSessionBus} from '../lib/services/portableBus.js';

const name = 'io.github.dandgabr.Elfvision.Config1';
const path = '/io/github/dandgabr/Elfvision/Config1';
const flags = Gio.DBusCallFlags.NO_AUTO_START;
const reply = new GLib.VariantType('(s)');
const bus = privateSessionBus({managed: true});
const other = privateSessionBus({managed: true});

function check(condition, message) {
    if (!condition)
        throw new Error(message);
}
function call(method, variant = null, connection = bus) {
    return JSON.parse(connection.call_sync(name, path, name, method, variant, reply, flags, 5000, null).deep_unpack()[0]);
}
function request(method, data) {
    return call(method, new GLib.Variant('(s)', [JSON.stringify(data)]));
}
function wait(id, state) {
    for (let i = 0; i < 100; i++) {
        const current = call('GetOperation', id);
        if (current.state === state)
            return current;
        if (current.state === 'failed')
            throw new Error(`Operation failed early: ${current.error}`);
        GLib.usleep(25_000);
    }
    throw new Error(`Operation did not reach ${state}`);
}

try {
    const concurrent = await Promise.all(Array.from({length: 25}, () => new Promise((resolve, reject) => {
        bus.call(name, path, name, 'GetConfiguration', null, reply, flags, 5000, null, (source, result) => {
            try { resolve(JSON.parse(source.call_finish(result).deep_unpack()[0])); }
            catch (error) { reject(error); }
        });
    })));
    check(concurrent.some(result => result.error === 'limited'), 'Configuration admitted an unbounded per-connection backlog');
    check(concurrent.some(result => !result.error), 'Configuration did not serve requests within its backlog limit');
    const {revision} = call('GetConfiguration');
    const config = request('ApplyChanges', {revision, action: 'add', provider: 'command-code'});
    const connector = config.connectors[0].id;
    const begin = () => request('BeginOperation', {revision: config.revision, action: 'key', connector});
    const pipe = Gio.Subprocess.new(['/usr/bin/cat'], Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE);
    try {
        const {id} = begin();
        const operation = new GLib.Variant('(s)', [id]);
        check(wait(operation, 'input').kind === 'key', 'Expected private key input form');
        check(call('GetOperation', operation, other).error === 'not_found', 'Operation view leaked to another sender');
        check(call('CancelOperation', operation, other).error === 'not_found', 'Another sender cancelled the operation');
        const input = new GLib.Variant('(sh)', [id, 0]);
        const fdList = new Gio.UnixFDList();
        fdList.append(pipe.get_stdout_pipe().get_fd());
        const submit = connection => JSON.parse(connection.call_with_unix_fd_list_sync(name, path, name, 'SubmitInput',
            input, reply, flags, 5000, fdList, null)[0].deep_unpack()[0]);
        check(submit(other).error === 'not_found', 'Another sender submitted private input');

        const devNull = Gio.File.new_for_path('/dev/null').read(null);
        const invalidFdList = new Gio.UnixFDList();
        try {
            invalidFdList.append(devNull.get_fd());
            const [invalid] = bus.call_with_unix_fd_list_sync(name, path, name, 'SubmitInput',
                input, reply, flags, 5000, invalidFdList, null);
            check(JSON.parse(invalid.deep_unpack()[0]).error === 'invalid_input', 'Accepted a descriptor other than a pipe');
        } finally {
            devNull.close(null);
        }
        check(submit(bus).error === 'timeout', 'An unclosed pipe did not time out');
        const malformed = Gio.Subprocess.new(['/usr/bin/cat'],
            Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE);
        try {
            malformed.get_stdin_pipe().write_all(new Uint8Array([255]), null);
            malformed.get_stdin_pipe().close(null);
            const malformedFds = new Gio.UnixFDList();
            malformedFds.append(malformed.get_stdout_pipe().get_fd());
            const [invalid] = bus.call_with_unix_fd_list_sync(name, path, name, 'SubmitInput',
                input, reply, flags, 5000, malformedFds, null);
            check(JSON.parse(invalid.deep_unpack()[0]).error === 'invalid_input', 'Malformed UTF-8 reached the domain');
        } finally {
            malformed.wait(null);
        }
        pipe.get_stdin_pipe().write_all(new TextEncoder().encode('synthetic invalid input!'), null);
        pipe.get_stdin_pipe().close(null);
        check(submit(bus).state === 'pending', 'Private input was rejected by the transport');
        check(wait(operation, 'failed').error === 'invalid_key', 'Domain did not receive the private input');

        const waiting = new GLib.Variant('(s)', [begin().id]);
        wait(waiting, 'input');
        check(call('CancelOperation', waiting).state === 'cancelled', 'Owner could not cancel an input wait');
    } finally {
        pipe.get_stdin_pipe().close(null);
        pipe.wait(null);
    }
} finally {
    other.close_sync(null);
    bus.close_sync(null);
}
