import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {openPortableProfile} from './portableProfile.js';
import {onTermination} from './termination.js';

export const iface = 'io.github.dandgabr.Elfvision1';
export const objectPath = '/io/github/dandgabr/Elfvision1';
const daemon = 'org.freedesktop.DBus';
const daemonPath = '/org/freedesktop/DBus';
const flags = Gio.DBusCallFlags.NO_AUTO_START;
const demoId = '00000000000000000000000000000000';
const maxSnapshotBytes = 256 * 1024;

function problem(code) {
    return Object.assign(new Error(code), {code});
}

export async function busIdentity(demo) {
    const config = demo ? null : await openPortableProfile().load();
    if (!demo && !config)
        throw problem('profile_missing');
    return {name: `${iface}.p${demo ? demoId : config.id.replaceAll('-', '')}`,
        profile: config?.id ?? 'default', mode: demo ? 'demo' : 'live'};
}

function privateBusAddress() {
    const address = GLib.getenv('DBUS_SESSION_BUS_ADDRESS') ?? '';
    const socket = /^unix:path=(\/[^,;]+)(?:,guid=[a-f0-9]{32})?$/.exec(address)?.[1];
    if (!socket || socket.includes('%'))
        throw problem('ipc_unavailable');
    const uid = Gio.Credentials.new().get_unix_user();
    const readMode = path => Gio.File.new_for_path(path)
        .query_info('unix::uid,unix::mode', Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
    const parent = readMode(GLib.path_get_dirname(socket));
    const file = readMode(socket);
    const parentMode = parent.get_attribute_uint32('unix::mode');
    const fileMode = file.get_attribute_uint32('unix::mode');
    if (parent.get_attribute_uint32('unix::uid') !== uid || file.get_attribute_uint32('unix::uid') !== uid ||
        (parentMode & 0o170000) !== 0o040000 || (parentMode & 0o077) !== 0 ||
        (fileMode & 0o170000) !== 0o140000)
        throw problem('ipc_unavailable');
    return address;
}

export function privateSessionBus({managed = false} = {}) {
    const address = privateBusAddress();
    if (!managed)
        return Gio.DBus.session;
    const bus = Gio.DBusConnection.new_for_address_sync(address,
        Gio.DBusConnectionFlags.AUTHENTICATION_CLIENT | Gio.DBusConnectionFlags.MESSAGE_BUS_CONNECTION, null, null);
    bus.set_exit_on_close(false);
    return bus;
}

function request(bus, method, name) {
    const parameter = method === 'RequestName' ? new GLib.Variant('(su)', [name, 4]) : new GLib.Variant('(s)', [name]);
    return bus.call_sync(daemon, daemonPath, daemon, method, parameter,
        new GLib.VariantType('(u)'), flags, 3000, null).deep_unpack()[0];
}

function quota(capacity, perSecond) {
    let available = capacity;
    let time = GLib.get_monotonic_time();
    return () => {
        const now = GLib.get_monotonic_time();
        available = Math.min(capacity, available + (now - time) * perSecond / 1e6);
        time = now;
        if (available < 1)
            return false;
        available--;
        return true;
    };
}

function readXml() {
    const rootDir = Gio.File.new_for_uri(import.meta.url).get_parent().get_parent().get_parent();
    const [, data] = rootDir.resolve_relative_path('docs/contracts/elfvision1.xml').load_contents(null);
    return new TextDecoder().decode(data);
}

function packed(value) {
    const text = JSON.stringify(value);
    // Include a conservative allowance for the D-Bus envelope and string terminator.
    if (new TextEncoder().encode(text).length > maxSnapshotBytes - 512)
        throw problem('snapshot_too_large');
    return new GLib.Variant('(s)', [text]);
}

export async function servePortableMonitor(demo) {
    const bus = privateSessionBus({managed: true});
    const identity = await busIdentity(demo);
    const xml = readXml();
    const {openPortableMonitor} = await import('./portableMonitor.js');
    const monitor = await openPortableMonitor({demo});
    let exported;
    let claimed = false;
    let unsubscribe;
    let unwatch;
    let closedHandler;
    let updateSource = 0;
    let revision = 0;
    let current;
    let lastSnapshot = null;
    let publicationError = null;
    let refresh = null;
    const allowRead = quota(20, 20);
    const allowRefresh = quota(1, 1);
    const capabilities = packed({schemaVersion: 1, profile: identity.profile, mode: identity.mode});
    try {
        try {
            const snapshot = monitor.snapshot();
            current = packed({...snapshot, revision});
            lastSnapshot = JSON.stringify(snapshot);
        } catch (_error) {
            publicationError = 'snapshot_too_large';
        }
        const publish = () => {
            if (updateSource)
                return;
            updateSource = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                updateSource = 0;
                try {
                    const snapshot = monitor.snapshot();
                    const serialized = JSON.stringify(snapshot);
                    if (!publicationError && serialized === lastSnapshot)
                        return GLib.SOURCE_REMOVE;
                    const next = packed({...snapshot, revision: revision + 1});
                    current = next;
                    lastSnapshot = serialized;
                    publicationError = null;
                    revision++;
                    exported.emit_signal('Changed', new GLib.Variant('(u)', [revision]));
                } catch (_error) {
                    publicationError = 'snapshot_too_large';
                }
                return GLib.SOURCE_REMOVE;
            });
        };
        const limited = invocation => invocation.return_dbus_error(`${iface}.Limited`, 'Request limit exceeded');
        exported = Gio.DBusExportedObject.wrapJSObject(xml, {
            GetCapabilitiesAsync(_parameters, invocation) {
                if (!allowRead()) return limited(invocation);
                invocation.return_value(capabilities);
            },
            GetSnapshotAsync(_parameters, invocation) {
                if (!allowRead()) return limited(invocation);
                if (publicationError) {
                    invocation.return_dbus_error(`${iface}.SnapshotTooLarge`, 'Snapshot limit exceeded');
                    return;
                }
                invocation.return_value(current);
            },
            RefreshAsync(_parameters, invocation) {
                if (!allowRefresh()) {
                    invocation.return_value(packed({result: 'limited'}));
                    return;
                }
                if (refresh) {
                    invocation.return_value(packed({result: 'grouped'}));
                    return;
                }
                refresh = monitor.refresh().finally(() => { refresh = null; publish(); }).catch(() => {});
                invocation.return_value(packed({result: 'accepted'}));
            },
        });
        exported.export(bus, objectPath);
        if (request(bus, 'RequestName', identity.name) !== 1)
            throw problem('busy');
        claimed = true;
        unsubscribe = monitor.subscribe(publish);
        await new Promise(resolve => {
            unwatch = onTermination(resolve);
            closedHandler = bus.connect('closed', resolve);
        });
    } finally {
        unwatch?.();
        unsubscribe?.();
        if (closedHandler)
            bus.disconnect(closedHandler);
        if (updateSource)
            GLib.source_remove(updateSource);
        exported?.unexport();
        try {
            if (claimed && !bus.is_closed())
                request(bus, 'ReleaseName', identity.name);
        } finally {
            try { await monitor.close(); }
            finally { if (!bus.is_closed()) bus.close_sync(null); }
        }
    }
}

export function getOwner(bus, name) {
    try {
        return bus.call_sync(daemon, daemonPath, daemon, 'GetNameOwner', new GLib.Variant('(s)', [name]),
            new GLib.VariantType('(s)'), flags, 3000, null).deep_unpack()[0];
    } catch (error) {
        if (Gio.DBusError.get_remote_error(error) === 'org.freedesktop.DBus.Error.NameHasNoOwner')
            return null;
        throw error;
    }
}

export async function callPortableBus(bus, owner, method, cancellable = null) {
    const response = await new Promise((resolve, reject) => bus.call(owner, objectPath, iface, method, null,
        new GLib.VariantType('(s)'), flags, 3000, cancellable,
        (source, result) => { try { resolve(source.call_finish(result).deep_unpack()[0]); } catch (error) { reject(error); } }));
    if (new TextEncoder().encode(response).length > maxSnapshotBytes)
        throw problem('snapshot_too_large');
    return JSON.parse(response);
}

export async function refreshThroughService(demo) {
    let bus, identity;
    try {
        bus = privateSessionBus();
        identity = await busIdentity(demo);
    } catch (_error) {
        return null;
    }
    const owner = getOwner(bus, identity.name);
    if (!owner)
        return null;
    const capabilities = await callPortableBus(bus, owner, 'GetCapabilities');
    if (capabilities.schemaVersion !== 1 || capabilities.profile !== identity.profile || capabilities.mode !== identity.mode)
        throw problem('ipc_incompatible');
    return callPortableBus(bus, owner, 'Refresh');
}

async function watchOnBus(bus, identity, {observe, once, cancellable}) {
    let owner = null;
    let generation = 0;
    let subscription = 0;
    let watch;
    let cancelId;
    let closed;
    let stopping = false;
    let pending = false;
    let requestedRevision = 0;
    let publishedRevision = -1;
    let presented = false;
    let retry = 0;
    let delay = 250;
    let incompatible = false;
    const reset = () => {
        generation++;
        requestedRevision = 0;
        publishedRevision = -1;
        presented = false;
        incompatible = false;
        delay = 250;
        if (retry) {
            GLib.source_remove(retry);
            retry = 0;
        }
        if (subscription) {
            bus.signal_unsubscribe(subscription);
            subscription = 0;
        }
    };
    try {
        await new Promise(resolve => {
            const done = () => { stopping = true; resolve(); };
            cancelId = cancellable?.connect(done);
            closed = bus.connect('closed', () => {
                if (!stopping)
                    observe({schemaVersion: 1, error: 'ipc_disconnected'});
                done();
            });
            async function sync() {
                if (stopping || pending || retry || incompatible || !owner)
                    return;
                const expectedOwner = owner;
                const version = generation;
                pending = true;
                try {
                    const snapshot = await callPortableBus(bus, expectedOwner, 'GetSnapshot', cancellable);
                    if (stopping || version !== generation || expectedOwner !== owner)
                        return;
                    if (snapshot.schemaVersion !== 1 || snapshot.profile !== identity.profile || snapshot.mode !== identity.mode ||
                        !Number.isSafeInteger(snapshot.revision)) {
                        incompatible = true;
                        observe({schemaVersion: 1, error: 'ipc_incompatible'});
                        if (once) done();
                        return;
                    }
                    if (snapshot.revision < Math.max(requestedRevision, publishedRevision)) {
                        retry = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, () => {
                            retry = 0;
                            sync().catch(() => {});
                            return GLib.SOURCE_REMOVE;
                        });
                        delay = Math.min(delay * 2, 2000);
                        return;
                    }
                    delay = 250;
                    if (!presented || snapshot.revision > publishedRevision) {
                        presented = true;
                        publishedRevision = snapshot.revision;
                        observe(snapshot);
                        if (once) done();
                    }
                } catch (error) {
                    if (!stopping && version === generation) {
                        presented = false;
                        const oversized = Gio.DBusError.get_remote_error(error) === `${iface}.SnapshotTooLarge`;
                        observe({schemaVersion: 1, error: oversized ? 'snapshot_too_large' : 'ipc_unavailable'});
                        if (once)
                            done();
                        else {
                            retry = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, () => {
                                retry = 0;
                                sync().catch(() => {});
                                return GLib.SOURCE_REMOVE;
                            });
                            delay = Math.min(delay * 2, 2000);
                        }
                    }
                } finally {
                    pending = false;
                    if (!stopping && owner && (version !== generation || publishedRevision < requestedRevision))
                        sync().catch(() => {});
                }
            }

            watch = Gio.bus_watch_name_on_connection(bus, identity.name, Gio.BusNameWatcherFlags.NONE,
                (_bus, _name, unique) => {
                    if (owner && owner !== unique)
                        observe({schemaVersion: 1, error: 'service_absent'});
                    reset();
                    owner = unique;
                    subscription = bus.signal_subscribe(unique, iface, 'Changed', objectPath, null,
                        Gio.DBusSignalFlags.NONE, (_connection, sender, _path, _iface, _signal, parameters) => {
                            if (sender !== owner)
                                return;
                            const [revision] = parameters.deep_unpack();
                            requestedRevision = Math.max(requestedRevision, revision);
                            if (requestedRevision > publishedRevision)
                                sync().catch(() => {});
                        });
                    sync().catch(() => {});
                }, () => {
                    reset();
                    owner = null;
                    if (!stopping) {
                        observe({schemaVersion: 1, error: 'service_absent'});
                        if (once) done();
                    }
                });
        });
    } finally {
        reset();
        if (watch)
            Gio.bus_unwatch_name(watch);
        if (closed)
            bus.disconnect(closed);
        if (cancelId)
            cancellable.disconnect(cancelId);
    }
}

export function reconnectDelay(cancellable) {
    let timer;
    let cancelId;
    return new Promise(resolve => {
        timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1000, () => {
            timer = 0;
            resolve();
            return GLib.SOURCE_REMOVE;
        });
        cancelId = cancellable.connect(resolve);
    }).finally(() => {
        if (timer)
            GLib.source_remove(timer);
        if (cancelId)
            cancellable.disconnect(cancelId);
    });
}

export async function watchPortableIdentity(identity, {observe, once = false, cancellable = new Gio.Cancellable()}) {
    while (!cancellable.is_cancelled()) {
        let bus;
        try {
            const address = privateBusAddress();
            const connectionFlags = Gio.DBusConnectionFlags.AUTHENTICATION_CLIENT |
                Gio.DBusConnectionFlags.MESSAGE_BUS_CONNECTION;
            bus = await new Promise((resolve, reject) => {
                Gio.DBusConnection.new_for_address(address, connectionFlags, null, cancellable, (_source, result) => {
                    try { resolve(Gio.DBusConnection.new_for_address_finish(result)); } catch (error) { reject(error); }
                });
            });
            bus.set_exit_on_close(false);
            if (!cancellable.is_cancelled())
                await watchOnBus(bus, identity, {observe, once, cancellable});
        } catch (error) {
            if (!cancellable.is_cancelled()) {
                if (once)
                    throw error;
                observe({schemaVersion: 1, error: 'ipc_unavailable'});
            }
        } finally {
            if (bus && !bus.is_closed())
                bus.close(null, null);
        }
        if (once || cancellable.is_cancelled())
            break;
        await reconnectDelay(cancellable);
    }
}

export async function watchPortableMonitor(demo, {observe, once = false, cancellable = null}) {
    const cancel = cancellable ?? new Gio.Cancellable();
    const stop = onTermination(() => cancel.cancel());
    try {
        const identity = await busIdentity(demo);
        await watchPortableIdentity(identity, {observe, once, cancellable: cancel});
    } finally {
        stop();
    }
}

export async function refreshPortableIdentity(identity, cancellable) {
    const bus = privateSessionBus();
    const owner = await new Promise((resolve, reject) => {
        bus.call(daemon, daemonPath, daemon, 'GetNameOwner', new GLib.Variant('(s)', [identity.name]),
            new GLib.VariantType('(s)'), flags, 3000, cancellable, (source, result) => {
                try { resolve(source.call_finish(result).deep_unpack()[0]); } catch (error) { reject(error); }
            });
    });
    const capabilities = await callPortableBus(bus, owner, 'GetCapabilities', cancellable);
    if (capabilities.schemaVersion !== 1 || capabilities.profile !== identity.profile || capabilities.mode !== identity.mode)
        throw problem('ipc_incompatible');
    return callPortableBus(bus, owner, 'Refresh', cancellable);
}
