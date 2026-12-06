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
        const schema = Gio.SettingsSchemaSource.new_from_directory(schemaDirectory, null, false).lookup(legacySchema, false);
        if (!schema)
            throw problem('legacy_schema_missing');
        return await profile.initialize(captureLegacyProfile(new Gio.Settings({settings_schema: schema})));
    } finally {
        lease.close();
    }
}

export async function bindLiveCredential(connectorId, collection = null) {
    const profile = openPortableProfile();
    const lease = await profile.acquire();
    try {
        await assertLegacyInactive();
        const config = await profile.load();
        const connector = config?.connectors.find(entry => entry.id === connectorId);
        if (!connector || connector.credentialMode === 'harness')
            throw problem('unknown_connector');
        if (config.transfers[connector.id])
            throw problem('transfer_pending');
        const kind = providerMeta(connector.providerId).auth === 'api-key' ? API_KEY : OAUTH_TOKENS;
        const store = await openCredentialStore();
        const gate = getDisconnectGate();
        let existing;
        try {
            const ticket = await gate.capture(connector.providerId);
            existing = await gate.withCredentialWrite(connector.providerId, ticket,
                () => store.bind(credentialAddress(connector.id, kind), collection));
        } finally {
            await gate.close();
        }
        if (kind === OAUTH_TOKENS)
            await openRotationJournal(journalDir(), connector.id).acknowledgeReplacement(decodeSecret(existing.value));
        return await profile.update(previous => ({
            ...previous, bindings: {...previous.bindings, [connector.id]: existing.reference},
        }));
    } finally {
        lease.close();
    }
}

export async function openLiveRuntime({profile = openPortableProfile(),
    openStore = openCredentialStore, gateFactory = () => GLib.getenv('DBUS_SESSION_BUS_ADDRESS')
        ? getDisconnectGate()
        : createFileOnlyDisconnectFacade(GLib.build_filenamev([journalDir(), 'headless'])),
    providerFactory = createProvider,
    ensureLegacyInactive = assertLegacyInactive} = {}) {
    const lease = await profile.acquire();
    let gate;
    const providers = [];
    const close = async () => {
        try { await gate?.close(); } finally { lease.close(); }
    };
    try {
        const config = await profile.load();
        if (!config)
            throw problem('profile_missing');

        await ensureLegacyInactive();
        const connectors = orderConnectors(config);
        const active = connectors.filter(connector => !connector.paused);
        const inUse = active.filter(connector => connector.credentialMode !== 'harness');
        let store;
        let storeIssue;
        if (inUse.length) {
            try { store = await openStore(); }
            catch (error) { storeIssue = error.code ?? 'unavailable'; }
        }
        const credentials = new Map();
        for (const connector of inUse) {
            const kind = providerMeta(connector.providerId).auth === 'api-key' ? API_KEY : OAUTH_TOKENS;
            const address = credentialAddress(connector.id, kind);
            const reference = config.bindings[connector.id];
            try {
                if (config.transfers[connector.id] && !config.transfers[connector.id].published)
                    throw problem('transfer_pending');
                if (!reference)
                    throw problem('credential_unbound');
                if (storeIssue)
                    throw problem(storeIssue);
                const current = await store.read(address, reference);
                if (!current)
                    throw problem('credential_missing');
                credentials.set(connector.id, {address, reference});
            } catch (error) {
                connector.credentialIssue = error.code ?? 'unavailable';
            }
        }
        if (active.some(connector => !connector.credentialIssue)) {
            gate = gateFactory();
            await gate.ready();
        }
        for (const connector of active) {
            if (connector.credentialIssue) {
                providers.push({...connector, name: connector.providerId, async fetch() {
                    throw new ProviderError('auth_required', 'credential is unavailable', {reason: 'keyring'});
                }});
                continue;
            }
            const ticket = await gate.capture(connector.providerId);
            const credential = credentials.get(connector.id);
            const deps = credential ? {
                lookupSecret: async () => (await store.read(credential.address, credential.reference))?.value ?? null,
                storeSecret: async (_id, _kind, value, _label, {ticket: writeTicket, expected}) =>
                    gate.withCredentialWrite(connector.providerId, writeTicket, async () => {
                        const current = await store.read(credential.address, credential.reference);
                        const decoded = decodeSecret(current?.value);
                        if (!decoded || decoded.gen !== expected.gen || decoded.refresh !== expected.refresh)
                            return false;
                        return store.replace(credential.address, credential.reference, current.value, value);
                    }),
                rotationJournal: openRotationJournal(journalDir(), connector.id),
            } : {};
            providers.push(providerFactory(connector.id, {
                providerId: connector.providerId, gate, ticket, deps,
                credentialMode: () => connector.credentialMode ?? 'extension',
            }));
        }
        const {directory, file} = cacheFor(config.id);
        return {providers, connectors, directory, file, profileId: config.id, mode: 'live', close,
            alertRules: config.alertRules, terminalAlerts: config.terminalAlerts};
    } catch (error) {
        await Promise.allSettled(providers.map(async provider => provider.dispose?.()));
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
