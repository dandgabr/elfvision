/* global TextEncoder */
// GNOME's configuration client uses the running session broker and its public projection.
import Gio from 'gi://Gio';
import 'gi://GioUnix';
import GLib from 'gi://GLib';

import {privateSessionBus} from '../services/portableBus.js';
import {diag} from '../services/diagnostics.js';

const NAME = 'io.github.dandgabr.Elfvision.Config1';
const PATH = '/io/github/dandgabr/Elfvision/Config1';
const STRING = new GLib.VariantType('(s)');
const TIMEOUT = 5000;

Gio._promisify(Gio.OutputStream.prototype, 'write_all_async', 'write_all_finish');

function problem(code) {
    return Object.assign(new Error(code), {code});
}

function unpack(reply) {
    let response;
    try {
        response = JSON.parse(reply.get_child_value(0).get_string()[0]);
    } catch {
        throw problem('invalid_response');
    }
    if (!response || response.schemaVersion !== 1)
        throw problem('invalid_response');
    if (response.error && !response.id)
        throw problem(response.error);
    return response;
}

export function watchConfiguration(observe, {onAbsent} = {}) {
    let current = null;
    let sequence = 0;
    let closed = false;
    let connection = null;
    let owner = null;
    let signal = 0;
    let retry = 0;
    const operations = new Map();

    function call(method, parameters, {destination = owner, fds = null} = {}) {
        if (!destination)
            return Promise.reject(problem('configuration_unavailable'));
        return new Promise((resolve, reject) => {
            const complete = (object, result, finish) => {
                try {
                    resolve(unpack(finish.call(object, result)));
                } catch (error) {
                    reject(typeof error.code === 'string' ? error : problem('configuration_unavailable'));
                }
            };
            if (fds) {
                connection.call_with_unix_fd_list(destination, PATH, NAME, method, parameters, STRING,
                    Gio.DBusCallFlags.NO_AUTO_START, TIMEOUT, fds, null,
                    (object, result) => complete(object, result, res => object.call_with_unix_fd_list_finish(res)[0]));
            } else {
                connection.call(destination, PATH, NAME, method, parameters, STRING,
                    Gio.DBusCallFlags.NO_AUTO_START, TIMEOUT, null,
                    (object, result) => complete(object, result, object.call_finish));
            }
        });
    }

    const single = value => new GLib.Variant('(s)', [value]);
    const json = value => single(JSON.stringify(value));
    const accepts = () => !closed && !!owner;
    const publish = value => {
        current = value;
        observe(value);
    };
    const clearRetry = () => {
        if (retry)
            GLib.source_remove(retry);
        retry = 0;
    };
    const refresh = async () => {
        if (!accepts())
            return;
        clearRetry();
        const serial = ++sequence;
        try {
            const value = await call('GetConfiguration', null);
            if (serial === sequence && accepts())
                publish(value);
        } catch {
            if (serial === sequence && accepts()) {
                retry = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 2, () => {
                    retry = 0;
                    void refresh();
                    return GLib.SOURCE_REMOVE;
                });
            }
        }
    };
    const clearSignal = () => {
        if (signal)
            connection.signal_unsubscribe(signal);
        signal = 0;
    };
    try {
        connection = privateSessionBus();
    } catch {
        // An unavailable or unsupported session bus stays offline.
        connection = null;
    }
    const watch = connection ? Gio.bus_watch_name_on_connection(connection, NAME, Gio.BusNameWatcherFlags.NONE,
        async (bus, _name, unique) => {
            if (closed)
                return;
            if (owner && owner !== unique) {
                sequence++;
                publish(null);
            }
            clearRetry();
            clearSignal();
            connection = bus;
            owner = unique;
            try {
                const capabilities = await call('GetCapabilities', null);
                if (capabilities.input !== true || capabilities.monitor !== true)
                    return;
            } catch {
                return;
            }
            if (closed || owner !== unique)
                return;
            signal = bus.signal_subscribe(unique, NAME, 'ConfigurationChanged', PATH, null,
                Gio.DBusSignalFlags.NONE, () => { void refresh(); });
            await refresh();
        },
        () => {
            if (closed)
                return;
            clearRetry();
            clearSignal();
            owner = null;
            sequence++;
            publish(null);
            onAbsent?.();
        }) : 0;

    const stop = async (id, destination) => {
        return call('CancelOperation', single(id), {destination});
    };

    return {
        refresh,
        async apply(changes) {
            const destination = owner;
            const value = await call('ApplyChanges', json({...changes, revision: changes.revision ?? current?.revision ?? 0}));
            if (accepts() && owner === destination) {
                sequence++;
                publish(value);
            }
            return value;
        },
        async begin(changes) {
            const destination = owner;
            const operation = await call('BeginOperation', json({...changes, revision: changes.revision ?? current?.revision ?? 0}));
            if (!['succeeded', 'failed', 'cancelled'].includes(operation.state)) {
                if (closed || owner !== destination) {
                    void stop(operation.id, destination).catch(() => {});
                    throw problem('cancelled');
                }
                operations.set(operation.id, destination);
            }
            return operation;
        },
        operation(id) {
            return call('GetOperation', single(id), {destination: operations.get(id) ?? null});
        },
        finish(id) {
            operations.delete(id);
        },
        cancel(id) {
            return stop(id, operations.get(id) ?? null);
        },
        async submit(id, input) {
            const destination = operations.get(id);
            if (!destination || closed)
                throw problem('cancelled');
            const bytes = new TextEncoder().encode(input);
            if (bytes.length === 0 || bytes.length > 8192) {
                bytes.fill(0);
                throw problem('invalid_input');
            }

            let relay;
            let reader;
            let writer;
            const fds = Gio.UnixFDList.new();
            const sending = new Gio.Cancellable();
            try {
                // GJS cannot retrieve pipe(2)'s descriptors through GLibUnix.open_pipe.
                // The fixed relay gives GIO a real anonymous pipe. Input goes only to stdin.
                relay = Gio.Subprocess.new(['/usr/bin/cat'],
                    Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
                reader = relay.get_stdout_pipe();
                writer = relay.get_stdin_pipe();
                const handle = fds.append(reader.get_fd());
                reader.close(null);
                const reply = call('SubmitInput', new GLib.Variant('(sh)', [id, handle]), {destination, fds}).catch(error => {
                    sending.cancel();
                    throw error;
                });
                const send = async () => {
                    try {
                        await writer.write_all_async(bytes, GLib.PRIORITY_DEFAULT, sending);
                    } finally {
                        writer.close(null);
                    }
                };
                const [result, sent] = await Promise.allSettled([reply, send()]);
                if (result.status === 'rejected')
                    throw result.reason;
                if (sent.status === 'rejected')
                    throw sent.reason;
                return result.value;
            } finally {
                bytes.fill(0);
                relay?.force_exit();
                for (const fd of fds.steal_fds())
                    GLib.close(fd);
                reader?.close(null);
                writer?.close(null);
            }
        },
        close() {
            if (closed)
                return;
            closed = true;
            if (watch)
                Gio.bus_unwatch_name(watch);
            clearRetry();
            clearSignal();
            for (const [id, destination] of operations)
                void stop(id, destination).catch(() => {});
            operations.clear();
        },
    };
}

const unit = 'elfvision.service';
const description = 'Elfvision GNOME session monitor';

function run(args, cancellable) {
    return new Promise((resolve, reject) => {
        const child = Gio.Subprocess.new(args, Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
        child.communicate_utf8_async(null, cancellable, (source, result) => {
            try {
                const [, output] = source.communicate_utf8_finish(result);
                resolve({ok: source.get_successful(), output: output.trim()});
            } catch (error) {
                reject(error);
            }
        });
    });
}

export async function startSessionService(extensionPath, cancellable) {
    const gjs = GLib.find_program_in_path('gjs');
    if (!gjs)
        return;
    const command = [gjs, '-m', GLib.build_filenamev([extensionPath, 'tools', 'elfvision.js']), 'session-service'];
    const systemctl = GLib.find_program_in_path('systemctl');
    const systemdRun = GLib.find_program_in_path('systemd-run');
    try {
        if (systemctl && systemdRun) {
            const control = [systemctl, '--user'];
            const state = await run([...control, 'show', '-p', 'LoadState', '--value', unit], cancellable);
            if (cancellable.is_cancelled())
                return;
            if (state.output === 'loaded') {
                const enabled = await run([...control, 'is-enabled', unit], cancellable);
                if (enabled.ok && !cancellable.is_cancelled() &&
                    !(await run([...control, 'start', '--no-block', unit], cancellable)).ok)
                    diag.log('monitor.start_failed');
                return;
            }
            if (state.output === 'not-found') {
                const started = await run([systemdRun, '--user', '--no-block', '--collect', `--unit=${unit}`,
                    `--description=${description}`, '--property=PartOf=graphical-session.target',
                    '--property=Restart=on-failure', '--property=RestartSec=5s', '--', ...command], cancellable);
                if (!started.ok && !(await run([...control, 'is-active', unit], cancellable)).ok)
                    diag.log('monitor.start_failed');
                return;
            }
            if (state.output)
                return;
        }
        if (!cancellable.is_cancelled())
            Gio.Subprocess.new(command, Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE);
    } catch {
        if (!cancellable.is_cancelled())
            diag.log('monitor.start_failed');
    }
}
