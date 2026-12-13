import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {createProvider} from '../providers/index.js';
import {providerMeta} from '../core/providerRegistry.js';
import {ProviderError} from '../core/errors.js';
import {decodeSecret} from '../oauth/secret.js';
import {cacheFor, orderConnectors, readLiveStatus} from './liveStatus.js';
import {assertShellViewOnly} from './panelGuard.js';
import {openPortableMonitor} from './portableMonitor.js';
import {onTermination} from './termination.js';
import {createFileOnlyDisconnectFacade, getDisconnectGate} from './disconnectGate.js';
import {openCredentialStore} from './credentialStore.js';
import {captureLegacyProfile, openPortableProfile} from './portableProfile.js';
import {openRotationJournal} from './rotationJournal.js';
import {API_KEY, OAUTH_TOKENS, credentialAddress} from './secrets.js';

const legacySchema = 'org.gnome.shell.extensions.gnome-ai-quota';
const journalDir = () => GLib.build_filenamev([GLib.get_home_dir(), '.local', 'state', 'elfvision']);

function problem(code) {
    return Object.assign(new Error(code), {code});
}

function call(bus, destination, path, iface, method, parameters, signature) {
    return new Promise((resolve, reject) => bus.call(destination, path, iface, method,
        parameters, new GLib.VariantType(signature), Gio.DBusCallFlags.NO_AUTO_START, 3000, null,
        (source, result) => {
            try { resolve(source.call_finish(result).deep_unpack()); } catch (error) { reject(error); }
        }));
}

export async function assertLegacyInactive() {
    // The explicit migration confirmation covers any other sessions. Check the
    // current bus too whenever it is available, without activating GNOME Shell.
    const address = GLib.getenv('DBUS_SESSION_BUS_ADDRESS');
    if (!address)
        return;
    const bus = Gio.DBus.session;
    await assertShellViewOnly((...args) => call(bus, ...args));
}

export async function migrateLiveProfile(schemaDirectory) {
    const profile = openPortableProfile();
    const lease = await profile.acquire();
    try {
        await assertLegacyInactive();
        return await profile.initialize(readLegacyProfile(schemaDirectory));
    } finally {
        lease.close();
    }
}

export function readLegacyProfile(schemaDirectory = Gio.File.new_for_uri(import.meta.url).get_parent()
    .get_parent().get_parent().get_child('schemas').get_path()) {
    let schema;
    try {
        schema = Gio.SettingsSchemaSource.new_from_directory(schemaDirectory, null, false).lookup(legacySchema, false);
    } catch (_error) {
        throw problem('legacy_schema_missing');
    }
    if (!schema)
        throw problem('legacy_schema_missing');
    return captureLegacyProfile(new Gio.Settings({settings_schema: schema}));
}

export async function bindLiveCredential(connectorId, collection = null, {
    profile = openPortableProfile(), ensureLegacyInactive = assertLegacyInactive, leaseHeld = false,
    openStore = openCredentialStore, gateFactory = getDisconnectGate, closeGate = true, rotationJournal = openRotationJournal,
} = {}) {
    const lease = leaseHeld ? null : await profile.acquire();
    try {
        await ensureLegacyInactive();
        const config = await profile.load();
        const connector = config?.connectors.find(entry => entry.id === connectorId);
        if (!connector || connector.credentialMode === 'harness')
            throw problem('unknown_connector');
        if (config.transfers[connector.id])
            throw problem('transfer_pending');
        const kind = providerMeta(connector.providerId).auth === 'api-key' ? API_KEY : OAUTH_TOKENS;
        const store = await openStore();
        const gate = gateFactory();
        let existing;
        try {
            await gate.ready();
            const ticket = await gate.capture(connector.providerId);
            existing = await gate.withCredentialWrite(connector.providerId, ticket,
                () => store.bind(credentialAddress(connector.id, kind), collection));
        } finally {
            if (closeGate)
                await gate.close();
        }
        if (kind === OAUTH_TOKENS)
            await rotationJournal(journalDir(), connector.id).acknowledgeReplacement(decodeSecret(existing.value));
        return await profile.update(previous => ({
            ...previous, bindings: {...previous.bindings, [connector.id]: existing.reference},
        }));
    } finally {
        lease?.close();
    }
}

export async function openLiveRuntime({profile = openPortableProfile(),
    openStore = openCredentialStore, gateFactory = () => GLib.getenv('DBUS_SESSION_BUS_ADDRESS')
        ? getDisconnectGate()
        : createFileOnlyDisconnectFacade(GLib.build_filenamev([journalDir(), 'headless'])),
    providerFactory = createProvider,
    ensureLegacyInactive = assertLegacyInactive, closeGate = true} = {}) {
    const lease = await profile.acquire();
    let gate;
    let closePromise;
    let issues = new Map();
    const credentialGate = () => gate ??= gateFactory();
    const close = () => closePromise ??= (async () => {
        try {
            if (closeGate)
                await gate?.close();
        } finally {
            lease.close();
        }
    })();

    async function rebuild(ids) {
        if (closePromise)
            throw problem('closed');
        const config = await profile.load();
        if (!config)
            throw problem('profile_missing');
        await ensureLegacyInactive();

        const connectors = orderConnectors(config);
        const requested = ids === null ? new Set(connectors.map(connector => connector.id)) : new Set(ids);
        const active = connectors.filter(connector => requested.has(connector.id) && !connector.paused);
        const managed = active.filter(connector => connector.credentialMode !== 'harness');
        let store;
        let storeIssue;
        if (managed.some(({id}) => config.bindings[id] && config.transfers[id]?.published !== false)) {
            try { store = await openStore(); }
            catch (error) { storeIssue = error.code ?? 'unavailable'; }
        }
        const credentials = new Map();
        for (const connector of managed) {
            const {id, providerId} = connector;
            const kind = providerMeta(providerId).auth === 'api-key' ? API_KEY : OAUTH_TOKENS;
            const address = credentialAddress(id, kind);
            const reference = config.bindings[id];
            try {
                if (config.transfers[id]?.published === false)
                    throw problem('transfer_pending');
                if (!reference)
                    throw problem('credential_unbound');
                if (storeIssue)
                    throw problem(storeIssue);
                if (!await store.read(address, reference))
                    throw problem('credential_missing');
                credentials.set(id, {address, reference});
            } catch (error) {
                connector.credentialIssue = error.code ?? 'unavailable';
            }
        }
        for (const connector of connectors) {
            if (!requested.has(connector.id) && issues.has(connector.id))
                connector.credentialIssue = issues.get(connector.id);
        }
        if (active.some(connector => !connector.credentialIssue))
            await credentialGate().ready();

        let reopening;
        async function readCredential({address, reference}) {
            const original = store;
            try {
                return await original.read(address, reference);
            } catch (error) {
                if (!['owner_changed', 'unavailable'].includes(error.code))
                    throw error;
                if (store === original) {
                    reopening ??= Promise.resolve().then(openStore).then(next => {
                        store = next;
                    }).finally(() => { reopening = null; });
                    await reopening;
                }
                return store.read(address, reference);
            }
        }

        const providers = [];
        try {
            for (const connector of active) {
                const {id, providerId} = connector;
                if (connector.credentialIssue) {
                    providers.push({...connector, name: providerId, async fetch() {
                        throw new ProviderError('auth_required', 'credential is unavailable', {reason: 'keyring'});
                    }});
                    continue;
                }
                const ticket = await gate.capture(providerId);
                const credential = credentials.get(id);
                const deps = credential ? {
                    lookupSecret: async () => (await readCredential(credential))?.value ?? null,
                    storeSecret: async (_id, _kind, value, _label, {ticket: writeTicket, expected}) =>
                        gate.withCredentialWrite(providerId, writeTicket, async () => {
                            const boundStore = store;
                            const current = await boundStore.read(credential.address, credential.reference);
                            const decoded = decodeSecret(current?.value);
                            if (!decoded || decoded.gen !== expected.gen || decoded.refresh !== expected.refresh)
                                return false;
                            return boundStore.replace(credential.address, credential.reference, current.value, value);
                        }),
                    rotationJournal: openRotationJournal(journalDir(), id),
                } : {};
                providers.push(providerFactory(id, {
                    providerId, gate, ticket, deps, projectId: connector.projectId,
                    credentialMode: () => connector.credentialMode ?? 'extension',
                }));
            }
        } catch (error) {
            await Promise.allSettled(providers.map(async provider => provider.dispose?.()));
            throw error;
        }
        issues = new Map(connectors.filter(connector => connector.credentialIssue)
            .map(connector => [connector.id, connector.credentialIssue]));
        return {providers, connectors, profileId: config.id, alertRules: config.alertRules, terminalAlerts: config.terminalAlerts};
    }

    try {
        const initial = await rebuild(null);
        return {...initial, ...cacheFor(initial.profileId), mode: 'live', close, credentialGate,
            reconfigure: (ids = []) => rebuild(ids)};
    } catch (error) {
        await close();
        throw error;
    }
}

export async function runLiveCommand(command, options = {}) {
    if (command === 'status')
        return readLiveStatus(options.profile);
    const monitor = await openPortableMonitor({poll: false, runtimeFactory: () => openLiveRuntime(options)});
    let stop;
    try {
        const halted = new Promise(resolve => { stop = onTermination(resolve); });
        const signal = await Promise.race([monitor.refresh().then(() => 0), halted]);
        if (signal)
            throw Object.assign(problem('interrupted'), {signal});
        return monitor.snapshot();
    } finally {
        try { await monitor.close(); } finally { stop?.(); }
    }
}
