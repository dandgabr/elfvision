import Gio from 'gi://Gio';
import GioUnix from 'gi://GioUnix';
import GLib from 'gi://GLib';

import {applyConfiguration, readConfiguration, runConfigurationOperation} from './configuration.js';
import {busIdentity, privateSessionBus, publishPortableMonitor, requestBusName} from './portableBus.js';
import {openPortableMonitor} from './portableMonitor.js';
import {openPortableProfile} from './portableProfile.js';
import {onTermination} from './termination.js';
import {diag} from './diagnostics.js';
import {getDisconnectGate} from './disconnectGate.js';

export const configurationName = 'io.github.dandgabr.Elfvision.Config1';
export const configurationPath = '/io/github/dandgabr/Elfvision/Config1';
const daemon = 'org.freedesktop.DBus';
const daemonPath = '/org/freedesktop/DBus';
const flags = Gio.DBusCallFlags.NO_AUTO_START;
const root = Gio.File.new_for_uri(import.meta.url).get_parent().get_parent().get_parent();
const uid = Gio.Credentials.new().get_unix_user();
const inputLimit = 8192;
const operationLifetime = 10 * 60;
const maxRequests = 64;
const maxRequestsPerSender = 8;
const maxOperations = 64;
const publicErrors = new Set([
    'ambiguous', 'binding_changed', 'borrowed_credential', 'busy', 'cancelled', 'confirmation_required',
    'credential_missing', 'credential_unbound', 'destination_unavailable', 'forbidden', 'harness_unavailable',
    'input_required', 'invalid_collection', 'invalid_input', 'invalid_key', 'legacy_active', 'limited', 'locked', 'not_found',
    'legacy_schema_missing', 'oauth_client_import_failed', 'oauth_client_not_found', 'oauth_config_missing', 'oauth_config_unsafe', 'oauth_unavailable', 'port_busy', 'occupied', 'orphaned-delete', 'orphaned-write', 'owner_changed', 'profile_exists',
    'profile_missing', 'stale', 'stale_revision', 'terms_required', 'transfer_pending', 'transfer_not_pending', 'transfer_not_published', 'unavailable', 'unknown_connector',
    'unknown_provider', 'unsupported', 'authorization_unavailable', 'bad_state', 'exchange_failed', 'denied', 'timeout',
]);

function problem(code) {
    return Object.assign(new Error(code), {code});
}

function errorCode(error) {
    return publicErrors.has(error?.code) ? error.code : 'operation_failed';
}

function response(value) {
    return new GLib.Variant('(s)', [JSON.stringify({schemaVersion: 1, ...value})]);
}

function parseRequest(value) {
    if (value.length > 65536)
        throw problem('invalid_input');
    let request;
    try { request = JSON.parse(value); }
    catch (_error) { throw problem('invalid_input'); }
    if (!request || typeof request !== 'object' || Array.isArray(request) ||
        Object.keys(request).some(key => !['revision', 'action', 'mode', 'connector', 'provider', 'label', 'order',
            'value', 'confirm', 'collection', 'acceptTerms', 'credentialMode'].includes(key)) ||
        typeof request.action !== 'string' ||
        !Number.isSafeInteger(request.revision) || request.revision < 0)
        throw problem('invalid_input');
    return request;
}

function call(bus, name, path, iface, method, parameters, reply) {
    return new Promise((resolve, reject) => bus.call(name, path, iface, method, parameters,
        new GLib.VariantType(reply), flags, 5000, null, (source, result) => {
            try { resolve(source.call_finish(result).deep_unpack()[0]); } catch (error) { reject(error); }
        }));
}

async function readPipe(invocation, handle, cancellable) {
    const list = invocation.get_message().get_unix_fd_list();
    if (list?.get_length() !== 1 || handle !== 0)
        throw problem('invalid_input');
    const stream = new GioUnix.InputStream({fd: list.get(handle), close_fd: true});
    const bytes = new Uint8Array(inputLimit);
    try {
        const info = Gio.File.new_for_path(`/proc/self/fd/${stream.get_fd()}`)
            .query_info('unix::mode', Gio.FileQueryInfoFlags.NONE, null);
        if ((info.get_attribute_uint32('unix::mode') & 0o170000) !== 0o010000)
            throw problem('invalid_input');
        let offset = 0;
        while (true) {
            const chunk = await new Promise((resolve, reject) => {
                stream.read_bytes_async(Math.min(1024, inputLimit - offset + 1), GLib.PRIORITY_DEFAULT,
                    cancellable, (source, result) => {
                        try { resolve(source.read_bytes_finish(result).get_data()); } catch (error) { reject(error); }
                    });
            });
            if (!chunk?.length)
                break;
            if (chunk.length + offset > inputLimit)
                throw problem('invalid_input');
            bytes.set(chunk, offset);
            offset += chunk.length;
        }
        let text;
        try { text = new TextDecoder('utf-8', {fatal: true}).decode(bytes.subarray(0, offset)); }
        catch (_error) { throw problem('invalid_input'); }
        if (text.includes('\0'))
            throw problem('invalid_input');
        return text;
    } finally {
        bytes.fill(0);
        stream.close(null);
    }
}

function createMonitorOwner(bus, profile, sessionStartup) {
    let lease = null;
    let active = null;
    let queue = Promise.resolve();
    let modeRevision = 0;
    let loginPending = sessionStartup;
    const revisionFor = revision => revision + modeRevision;
    const leasedProfile = {...profile, acquire: () => {
        if (!lease)
            return profile.acquire();
        return {close() {}};
    }};
    const serialize = work => {
        const next = queue.then(work);
        queue = next.catch(() => {});
        return next;
    };
    const release = () => {
        lease?.close();
        lease = null;
    };
    const open = demo => openPortableMonitor({demo, profile: leasedProfile, closeGate: false});

    async function start(mode) {
        const demo = mode === 'demo';
        const identity = await busIdentity(demo);
        const runtime = await open(demo);
        try {
            active = {mode, runtime, unpublish: publishPortableMonitor(bus, identity, runtime)};
        } catch (error) {
            await runtime.close();
            throw error;
        }
    }

    async function stop() {
        if (!active)
            return;
        const previous = active;
        active = null;
        try { previous.unpublish(); } finally {
            try { await previous.runtime.close(); } finally { release(); }
        }
    }

    async function setMode(mode, revision, atLogin = false) {
        if (![null, 'demo', 'live'].includes(mode))
            throw problem('invalid_input');
        if (atLogin && !loginPending)
            return;
        lease ??= await profile.acquire();
        try {
            const current = await profile.load();
            if (revision !== undefined && revision !== revisionFor(current?.revision ?? 0))
                throw problem('stale_revision');
            if ((atLogin && !current?.autoStartLive) || mode === (active?.mode ?? null)) {
                loginPending = false;
                return;
            }
            if (mode === 'live' && !current)
                throw problem('profile_missing');
            const previousMode = active?.mode;
            try {
                if (active) {
                    const previous = active;
                    active = null;
                    try { previous.unpublish(); } finally { await previous.runtime.close(); }
                }
                if (mode) {
                    try { await start(mode); }
                    catch (error) {
                        if (previousMode)
                            await start(previousMode).catch(() => {});
                        throw error;
                    }
                }
            } finally {
                if (previousMode !== active?.mode)
                    modeRevision++;
            }
            loginPending = false;
        } finally {
            if (!active)
                release();
        }
    }

    async function mutate(work, request) {
        lease ??= await profile.acquire();
        try {
            const previous = await profile.load();
            if (request.revision !== revisionFor(previous?.revision ?? 0))
                throw problem('stale_revision');
            const reconfigure = active && !['appearance', 'auto-start-live'].includes(request.action) &&
                (['alerts', 'create', 'migrate'].includes(request.action) ||
                 (request.action === 'demo' ? active.mode === 'demo' : (request.mode ?? 'live') === active.mode));
            if (!reconfigure)
                return await work();
            const {runtime, mode} = active;
            const entries = config => mode === 'demo' ? config?.demo?.connectors ?? [] : config?.connectors ?? [];
            const old = entries(previous);
            const oldIds = new Set(old.map(item => item.id));
            const {action, connector, provider, value} = request;
            let ids = [];
            if (action === 'remove-all' || (action === 'demo' && value?.scenario !== undefined &&
                value.scenario !== previous?.demo?.scenario) ||
                (mode === 'demo' && ['create', 'migrate'].includes(action))) {
                ids = null;
            } else if (action === 'demo') {
                const before = previous?.demo?.connected ?? [];
                const after = Array.isArray(value?.connected) ? value.connected : before;
                const wanted = Array.isArray(value?.connectors) ? new Set(value.connectors.map(item => item?.id)) : oldIds;
                ids = [...new Set([...before, ...after])].filter(id =>
                    !wanted.has(id) || before.includes(id) !== after.includes(id));
            } else if (['oauth-client', 'oauth-client-import'].includes(action)) {
                const providerId = provider ?? old.find(item => item.id === connector)?.providerId;
                ids = old.filter(item => item.providerId === providerId).map(item => item.id);
            } else if (connector && !['rename', 'reorder'].includes(action)) {
                ids = [connector];
            }
            try {
                await runtime.drain(ids);
            } catch (error) {
                modeRevision++;
                await stop();
                throw error;
            }
            // Reconcile the durable state even if a multi-connector write partially succeeds.
            const outcome = await work().then(value => ({value}), error => ({error}));
            try {
                const ready = ids === null ? null : [...new Set([...ids, ...entries(await profile.load())
                    .filter(item => !oldIds.has(item.id)).map(item => item.id)])];
                await runtime.reconfigure(ready);
            } catch (error) {
                modeRevision++;
                await stop();
                throw error;
            }
            if (outcome.error)
                throw outcome.error;
            return outcome.value;
        } finally {
            if (!active)
                release();
        }
    }

    return {leasedProfile, revisionFor, read: serialize, mode: () => active?.mode ?? null,
        credentialGate: () => active?.runtime.credentialGate,
        loginPending: () => loginPending,
        startLiveOnLogin: () => serialize(async () => {
            try {
                await setMode('live', undefined, true);
            } catch (error) {
                if (!['legacy_active', 'busy'].includes(error.code))
                    throw error;
            }
            return loginPending;
        }),
        hasRetryableCredentials: () => active?.mode === 'live' && active.runtime.hasRetryableCredentials(),
        retryCredentials: () => serialize(() => active?.mode === 'live' && active.runtime.retryCredentials()),
        setMode: (mode, revision) => serialize(() => setMode(mode, revision)),
        withMutation: (work, request) => serialize(() => mutate(work, request)),
        close: () => serialize(stop)};
}

export async function serveConfiguration({initialMode = null, sessionStartup = false} = {}) {
    const bus = privateSessionBus({managed: true});
    const profile = openPortableProfile();
    const monitor = createMonitorOwner(bus, profile, sessionStartup);
    const operations = new Map();
    const jobs = new Set();
    const inFlight = new Set();
    const callers = new Map();
    let closed;
    let stopSignals;
    let subscription;
    let idleProfileTimer;
    let idleObservation;
    let retryTimer = 0;
    let retryWork;
    let exported;
    let claimed = false;
    let closing = false;
    let lastChange = '';
    let ready;
    function scheduleRetry(delay = 5) {
        if (closing || retryTimer || retryWork || (!monitor.loginPending() && !monitor.hasRetryableCredentials()))
            return;
        retryTimer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, delay, () => {
            retryTimer = 0;
            retryWork = (async () => {
                const wasPending = monitor.loginPending();
                const pending = await monitor.startLiveOnLogin();
                if (wasPending && !pending)
                    await signalCurrent();
                return await monitor.retryCredentials() || pending;
            })().catch(() => {
                diag.log('monitor.retry_failed');
                return true;
            }).then(pending => {
                retryWork = null;
                scheduleRetry(pending ? Math.min(delay * 2, 60) : 5);
            });
            return GLib.SOURCE_REMOVE;
        });
    }
    const configuration = () => monitor.read(async () => {
        const document = await readConfiguration(profile);
        return {...document, mode: monitor.mode(), revision: monitor.revisionFor(document.revision)};
    });
    const signalChange = document => {
        scheduleRetry();
        const change = {profile: document.profile, revision: document.revision};
        const serialized = JSON.stringify(change);
        if (serialized !== lastChange && !bus.is_closed()) {
            lastChange = serialized;
            exported.emit_signal('ConfigurationChanged', new GLib.Variant('(s)', [serialized]));
        }
    };
    const signalCurrent = () => configuration().then(document => {
        signalChange(document);
        return document;
    }, () => diag.log('file.failed', {phase: 'config', cause: 'parse'}));
    const cancel = op => {
        if (!op.committing && op.done === null) {
            op.cancellable.cancel();
            op.input?.reject(problem('cancelled'));
            op.input = null;
            op.view = {id: op.view.id, state: 'cancelled'};
        }
    };
    const lookup = (id, sender) => {
        const op = operations.get(id);
        if (!op || op.sender !== sender)
            throw problem('not_found');
        return op;
    };

    const getCredentialGate = () => monitor.credentialGate()?.() ?? getDisconnectGate();

    function begin(sender, request) {
        const now = GLib.get_monotonic_time();
        for (const [id, op] of operations) {
            if (op.done !== null && (now - op.done) > 60 * 1e6)
                operations.delete(id);
        }
        if (operations.size >= maxOperations || jobs.size >= maxOperations || [...operations.values()].filter(op => op.sender === sender && op.done === null).length >= 4)
            throw problem('limited');
        const id = GLib.uuid_string_random();
        const op = {sender, view: {id, state: 'pending'}, cancellable: new Gio.Cancellable(), input: null,
            committing: false, done: null, reading: false};
        operations.set(id, op);
        const timeout = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, operationLifetime, () => {
            cancel(op);
            return GLib.SOURCE_CONTINUE;
        });
        const context = {
            schemaDirectory: root.get_child('schemas').get_path(),
            cancellable: op.cancellable, getCredentialGate, gateFactory: getCredentialGate, closeGate: false,
            revisionFor: monitor.revisionFor,
            withMutation: (work, intent) => monitor.withMutation(async () => {
                if (op.cancellable.is_cancelled())
                    throw problem('cancelled');
                op.committing = true;
                return work();
            }, intent),
            authorize: url => {
                if (op.cancellable.is_cancelled())
                    throw problem('cancelled');
                op.view = {id, state: 'authorize', url};
            },
            readInput: kind => new Promise((resolve, reject) => {
                if (op.cancellable.is_cancelled()) {
                    reject(problem('cancelled'));
                    return;
                }
                op.view = {...op.view, state: op.view.url ? 'authorize' : 'input', kind};
                op.input = {resolve, reject};
            }),
        };
        const job = (async () => {
            try {
                const {configuration: document, ...result} = await runConfigurationOperation(
                    monitor.leasedProfile, request, context);
                const current = document ? await signalCurrent() : null;
                if (!op.cancellable.is_cancelled())
                    op.view = {id, state: 'succeeded', result: {...result, revision: current?.revision ?? request.revision}};
            } catch (error) {
                if (!op.cancellable.is_cancelled())
                    op.view = {id, state: 'failed', error: errorCode(error)};
                await signalCurrent();
            } finally {
                GLib.source_remove(timeout);
                op.done = GLib.get_monotonic_time();
                op.input?.reject(problem('cancelled'));
                op.input = null;
            }
        })();
        jobs.add(job);
        job.then(() => jobs.delete(job));
        return op.view;
    }

    async function submit(sender, id, handle, invocation) {
        const op = lookup(id, sender);
        if (!op.input || op.reading)
            throw problem('input_required');
        const pendingInput = op.input;
        const readerCancellation = new Gio.Cancellable();
        const opCancellation = op.cancellable.connect(() => readerCancellation.cancel());
        let timedOut = false;
        const deadline = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 4000, () => {
            timedOut = true;
            readerCancellation.cancel();
            return GLib.SOURCE_REMOVE;
        });
        op.reading = true;
        try {
            const text = await readPipe(invocation, handle, readerCancellation);
            if (op.input !== pendingInput)
                throw problem('cancelled');
            op.input = null;
            op.view = {id, state: 'pending'};
            pendingInput.resolve(text);
            return op.view;
        } catch (error) {
            if (op.cancellable.is_cancelled())
                throw problem('cancelled');
            if (timedOut)
                throw problem('timeout');
            throw error;
        } finally {
            if (!timedOut)
                GLib.source_remove(deadline);
            op.cancellable.disconnect(opCancellation);
            op.reading = false;
        }
    }

    const handler = (work, waitForStartup = true) => (parameters, invocation) => {
        const sender = invocation.get_sender();
        if (!claimed || closing || !sender?.startsWith(':')) {
            invocation.return_value(response({error: 'forbidden'}));
            return;
        }
        const caller = callers.get(sender) ?? {count: 0, gone: false};
        if (caller.gone || caller.count >= maxRequestsPerSender || inFlight.size >= maxRequests) {
            invocation.return_value(response({error: 'limited'}));
            return;
        }
        caller.count++;
        callers.set(sender, caller);
        const job = (async () => {
            try {
                const senderUid = await call(bus, daemon, daemonPath, daemon, 'GetConnectionUnixUser',
                    new GLib.Variant('(s)', [sender]), '(u)');
                if (senderUid !== uid)
                    throw problem('forbidden');
                if (waitForStartup)
                    await ready;
                if (closing || caller.gone)
                    throw problem('cancelled');
                invocation.return_value(response(await work(parameters, sender, invocation)));
            } catch (error) {
                invocation.return_value(response({error: errorCode(error)}));
            }
        })();
        inFlight.add(job);
        job.then(() => {
            inFlight.delete(job);
            if (--caller.count === 0)
                callers.delete(sender);
        });
    };

    try {
        const [, bytes] = root.resolve_relative_path('docs/contracts/configuration-v1.xml').load_contents(null);
        exported = Gio.DBusExportedObject.wrapJSObject(new TextDecoder().decode(bytes), {
            GetCapabilitiesAsync: handler(() => ({input: true, monitor: true}), false),
            GetConfigurationAsync: handler(configuration),
            ApplyChangesAsync: handler(async ([raw]) => {
                const request = parseRequest(raw);
                let document;
                try {
                    if (request.action === 'monitor') {
                        await monitor.setMode(request.mode, request.revision);
                        document = await configuration();
                    } else {
                        await applyConfiguration(monitor.leasedProfile, request, {
                            withMutation: monitor.withMutation, revisionFor: monitor.revisionFor, schemaDirectory: root.get_child('schemas').get_path(),
                        });
                        document = await configuration();
                    }
                } catch (error) {
                    await signalCurrent();
                    throw error;
                }
                signalChange(document);
                return document;
            }),
            BeginOperationAsync: handler(([raw], sender) => begin(sender, parseRequest(raw))),
            GetOperationAsync: handler(([id], sender) => lookup(id, sender).view),
            CancelOperationAsync: handler(([id], sender) => {
                const op = lookup(id, sender);
                cancel(op);
                return op.view;
            }),
            SubmitInputAsync: handler(([id, handle], sender, invocation) => submit(sender, id, handle, invocation)),
        });
        exported.export(bus, configurationPath);
        if (requestBusName(bus, 'RequestName', configurationName) !== 1) {
            if (sessionStartup)
                return;
            throw problem('busy');
        }
        claimed = true;
        const stopping = new Promise(resolve => {
            closed = bus.connect('closed', resolve);
            stopSignals = onTermination(resolve);
        });
        subscription = bus.signal_subscribe(daemon, daemon, 'NameOwnerChanged', daemonPath, null,
            Gio.DBusSignalFlags.NONE, (_bus, _sender, _path, _iface, _signal, parameters) => {
                const [name, old, current] = parameters.deep_unpack();
                if (current || old !== name || !name.startsWith(':'))
                    return;
                const caller = callers.get(name);
                if (caller)
                    caller.gone = true;
                for (const [id, op] of operations) {
                    if (op.sender === name) {
                        cancel(op);
                        operations.delete(id);
                    }
                }
            });
        ready = (async () => {
            if (initialMode)
                await monitor.setMode(initialMode);
            else
                await monitor.startLiveOnLogin();
            return configuration();
        })();
        signalChange(await ready);
        // Offline CLI/TUI edits may replace the profile when the broker has no monitor lease.
        idleProfileTimer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => {
            if (!monitor.mode() && !idleObservation)
                idleObservation = signalCurrent().finally(() => { idleObservation = null; });
            return GLib.SOURCE_CONTINUE;
        });
        await stopping;
    } finally {
        closing = true;
        if (idleProfileTimer)
            GLib.source_remove(idleProfileTimer);
        if (retryTimer)
            GLib.source_remove(retryTimer);
        for (const op of operations.values())
            cancel(op);
        await Promise.allSettled([...jobs, ...inFlight, idleObservation, retryWork]);
        stopSignals?.();
        if (closed)
            bus.disconnect(closed);
        if (subscription)
            bus.signal_unsubscribe(subscription);
        exported?.unexport();
        try {
            try { await monitor.close(); } finally { await getDisconnectGate().close(); }
        } finally {
            if (!bus.is_closed()) {
                if (claimed)
                    requestBusName(bus, 'ReleaseName', configurationName);
                bus.close_sync(null);
            }
        }
    }
}
