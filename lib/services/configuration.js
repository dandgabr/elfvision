import GLib from 'gi://GLib';

import {normalizeAlertSettings, QUOTA_TYPES, validThresholdPair} from '../core/alerts.js';
import {isConnectorProject, providerIdForConnector, validateConnectors} from '../core/connectors.js';
import {harnessCredentialSource} from '../core/harnessSources.js';
import {PROVIDERS, providerMeta} from '../core/providerRegistry.js';
import {SCENARIOS} from '../providers/demo.js';
import {openCredentialStore} from './credentialStore.js';
import {getDisconnectGate} from './disconnectGate.js';
import {assertLegacyInactive, bindLiveCredential, readLegacyProfile} from './liveRuntime.js';
import {orderConnectors} from './liveStatus.js';
import {readLocalConfigAsync} from './localConfig.js';
import {editAccount} from './portableAccounts.js';
import {APPEARANCE_CHOICES, portableAppearance} from './portableProfile.js';
import {enumerateConnectorIdentities} from './secrets.js';

const confirmationActions = ['cancel-move', 'remove-origin', 'forget-origin', 'remove', 'remove-all', 'recover'];
const credentialActions = ['key', 'connect', 'move', 'cancel-move', 'remove-origin', 'forget-origin', 'remove'];
const connectorEdits = ['add', 'rename', 'project', 'reorder', 'pause', 'resume'];
const emptyDemo = () => ({configured: true, connectors: [], connected: [], order: [], scenario: 'steady'});
const publicConnector = ({id, providerId, label, projectId}) => ({id, providerId, label, ...(projectId ? {projectId} : {})});

function problem(code) {
    return Object.assign(new Error(code), {code});
}

function check(condition, code = 'invalid_input') {
    if (!condition)
        throw problem(code);
}

function patch(value, fields) {
    check(value && typeof value === 'object' && !Array.isArray(value));
    check(Object.keys(value).every(field => fields.includes(field)));
    return value;
}

function publicConfiguration(config, mode) {
    const demo = config?.demo ?? emptyDemo();
    const connectors = config ? orderConnectors(config).map(connector => {
        const {id, paused} = connector;
        const move = config.transfers[id];
        const credentialMode = connector.credentialMode ?? 'extension';
        return {...publicConnector(connector), paused, credentialMode,
            credentialState: credentialMode === 'harness' ? 'borrowed'
                : move && !move.published ? 'transfer_pending'
                    : config.bindings[id] ? 'bound' : 'credential_unbound',
            ...(move ? {transfer: {source: move.source.collection, target: move.target, published: move.published}} : {})};
    }) : [];
    return {schemaVersion: 1, profile: config?.id ?? null, revision: config?.revision ?? 0, mode, connectors,
        providers: PROVIDERS.filter(meta => meta.available).map(({id, name, auth, terms}) => ({id, name, auth, terms: Boolean(terms)})),
        alertRules: config?.alertRules ?? normalizeAlertSettings(), terminalAlerts: config?.terminalAlerts ?? true,
        autoStartLive: config?.autoStartLive ?? false,
        appearance: portableAppearance(config?.appearance),
        appearanceConfigured: Object.keys(config?.appearance ?? {}),
        demo: {connectors: demo.connectors.map(publicConnector), order: demo.order,
            connected: demo.connected, scenario: demo.scenario}};
}

export async function readConfiguration(profile, mode = null, {readOAuth = readLocalConfigAsync} = {}) {
    const document = publicConfiguration(await profile.load(), mode);
    const gemini = document.connectors.filter(row => row.providerId === 'gemini-api');
    if (gemini.length) {
        const saved = (await readOAuth()).providers['gemini-api'];
        for (const row of gemini) {
            row.geminiSetup = !row.projectId ? 'project' : !saved?.clientId || !saved.clientSecret ? 'client'
                : row.credentialState === 'bound' ? 'ready' : 'login';
        }
    }
    return document;
}

function validateRequest(request) {
    check(request && Number.isSafeInteger(request.revision) && request.revision >= 0);
    check(request.mode === undefined || request.mode === 'live' || request.mode === 'demo');
}

async function withRevision(profile, request, work, context, mutate = true) {
    validateRequest(request);
    const run = async () => {
        check(!context.cancellable?.is_cancelled(), 'cancelled');
        const lease = await profile.acquire();
        try {
            const config = await profile.load();
            const current = context.revisionFor?.(config?.revision ?? 0) ?? (config?.revision ?? 0);
            check(request.revision === current, 'stale_revision');
            check(!context.cancellable?.is_cancelled(), 'cancelled');
            return await work(config);
        } finally {
            lease.close();
        }
    };
    return mutate && context.withMutation ? context.withMutation(run, request) : run();
}

function findConnector(connectors, id) {
    const connector = connectors.find(entry => entry.id === id);
    check(connector, 'unknown_connector');
    return connector;
}

function knownIds(ids, connectors) {
    check(Array.isArray(ids) && ids.length <= connectors.length && new Set(ids).size === ids.length &&
        ids.every(id => connectors.some(connector => connector.id === id)));
    return ids;
}

function validatedConnectors(connectors) {
    try {
        return validateConnectors(connectors);
    } catch (_error) {
        throw problem('invalid_input');
    }
}

function editConnectors(state, request) {
    const {action, connector: id, provider, order} = request;
    const {connectors} = state;
    if (action === 'add') {
        const meta = providerMeta(provider);
        check(meta?.available, 'unknown_provider');
        const projectId = provider === 'gemini-api' && request.mode !== 'demo' ? request.value ?? '' : '';
        check(projectId === '' || isConnectorProject(provider, projectId));
        if (projectId && connectors.some(entry => entry.providerId === provider && entry.projectId === projectId))
            return state;
        const connector = {id: `${meta.id}--${GLib.uuid_string_random()}`, providerId: meta.id,
            label: request.label ?? meta.name, username: '', ...(projectId ? {projectId} : {})};
        return {...state, connectors: validatedConnectors([...connectors, connector])};
    }
    if (action === 'reorder')
        return {...state, order: knownIds(order ?? request.value?.order, connectors)};
    const connector = findConnector(connectors, id);
    if (action === 'project') {
        check(request.mode !== 'demo' && isConnectorProject(connector.providerId, request.value));
        check(connector.providerId !== 'gemini-api' || !request.value ||
            !connectors.some(entry => entry.id !== id && entry.providerId === 'gemini-api' && entry.projectId === request.value));
        return {...state, connectors: validatedConnectors(connectors.map(entry =>
            entry.id === id ? {...entry, projectId: request.value} : entry))};
    }
    if (action === 'rename') {
        return {...state, connectors: validatedConnectors(connectors.map(connector =>
            connector.id === id ? {...connector, label: request.label} : connector))};
    }
    if (request.mode === 'demo') {
        const connected = state.connected.filter(connectedId => connectedId !== id);
        return {...state, connected: action === 'resume' ? [...connected, id] : connected};
    }
    const paused = state.paused.filter(pausedId => pausedId !== id);
    return {...state, paused: action === 'pause' ? [...paused, id] : paused};
}

function booleanProperty(value, key) {
    check(!Object.hasOwn(value, key) || typeof value[key] === 'boolean');
}

function intervalProperty(value, key, min, max) {
    check(!Object.hasOwn(value, key) ||
        (Number.isInteger(value[key]) && value[key] >= min && value[key] <= max));
}

function editAlerts(config, raw) {
    const value = patch(raw, ['alertRules', 'terminalAlerts']);
    booleanProperty(value, 'terminalAlerts');
    const rules = Object.hasOwn(value, 'alertRules')
        ? patch(value.alertRules, ['thresholds', 'connection', 'hysteresis']) : {};
    booleanProperty(rules, 'connection');
    intervalProperty(rules, 'hysteresis', 1, 20);
    const changes = Object.hasOwn(rules, 'thresholds') ? patch(rules.thresholds, QUOTA_TYPES) : {};
    const thresholds = {...config.alertRules.thresholds};
    for (const [type, input] of Object.entries(changes)) {
        const rule = patch(input, ['enabled', 'percent', 'warningEnabled', 'warningPercent']);
        booleanProperty(rule, 'enabled');
        booleanProperty(rule, 'warningEnabled');
        intervalProperty(rule, 'percent', 1, 100);
        intervalProperty(rule, 'warningPercent', 1, 99);
        const next = {...thresholds[type], ...rule};
        check(!next.warningEnabled || validThresholdPair(next.warningPercent, next.percent));
        thresholds[type] = next;
    }
    return {...config, terminalAlerts: value.terminalAlerts ?? config.terminalAlerts,
        alertRules: {...config.alertRules, ...rules, thresholds}};
}

function editAppearance(config, raw) {
    const value = patch(raw, Object.keys(APPEARANCE_CHOICES));
    for (const [key, choice] of Object.entries(value))
        check(APPEARANCE_CHOICES[key].includes(choice));
    return {...config, appearance: {...config.appearance, ...value}};
}

function editDemo(config, raw) {
    const value = patch(raw, ['connectors', 'connected', 'order', 'scenario']);
    const connectors = Object.hasOwn(value, 'connectors')
        ? validatedConnectors(Array.isArray(value.connectors) ? value.connectors.map(entry =>
            ({...entry, username: '', credentialMode: 'extension'})) : null)
        : config.demo.connectors;
    const retain = key => config.demo[key].filter(id => connectors.some(connector => connector.id === id));
    const connected = Object.hasOwn(value, 'connected') ? knownIds(value.connected, connectors) : retain('connected');
    const order = Object.hasOwn(value, 'order') ? knownIds(value.order, connectors) : retain('order');
    const scenario = Object.hasOwn(value, 'scenario') ? value.scenario : config.demo.scenario;
    check(SCENARIOS.includes(scenario));
    return {...config, demo: {configured: true, connectors, connected, order, scenario}};
}

export async function applyConfiguration(profile, request, context = {}) {
    const mode = context.mode ?? null;
    return withRevision(profile, request, async config => {
        const {action, value} = request;
        const demoOnly = action === 'demo' || (request.mode === 'demo' && connectorEdits.includes(action));
        if (!demoOnly && action !== 'auto-start-live')
            await (context.ensureLegacyInactive ?? assertLegacyInactive)();
        if (action === 'create' || action === 'migrate') {
            check(!config, 'profile_exists');
            if (action === 'migrate')
                check(request.confirm === true, 'confirmation_required');
            const legacy = action === 'migrate'
                ? await (context.readLegacy ?? readLegacyProfile)(context.schemaDirectory) : null;
            return publicConfiguration(await profile.initialize(legacy), mode);
        }
        check(config, 'profile_missing');
        let next;
        if (connectorEdits.includes(action)) {
            next = request.mode === 'demo'
                ? {...config, demo: editConnectors(config.demo, request)} : editConnectors(config, request);
        } else if (action === 'alerts') {
            next = editAlerts(config, value);
        } else if (action === 'appearance') {
            next = editAppearance(config, value);
        } else if (action === 'auto-start-live') {
            check(request.mode === undefined && typeof value === 'boolean');
            next = {...config, autoStartLive: value};
        } else if (action === 'demo') {
            next = editDemo(config, value);
        } else {
            throw problem('invalid_input');
        }
        return publicConfiguration(await profile.update(() => next), mode);
    }, context);
}

function demoRemove(config, request) {
    const demo = config.demo;
    if (request.action === 'remove-all')
        return {...config, demo: {...emptyDemo(), scenario: demo.scenario}};
    const {id} = findConnector(demo.connectors, request.connector);
    return {...config, demo: {...demo,
        connectors: demo.connectors.filter(entry => entry.id !== id),
        connected: demo.connected.filter(entry => entry !== id),
        order: demo.order.filter(entry => entry !== id)}};
}

function setHarnessMode(config, request) {
    const connector = findConnector(config.connectors, request.connector);
    const meta = providerMeta(connector.providerId);
    const value = typeof request.value === 'object' ? request.value?.credentialMode : request.value;
    const credentialMode = value ?? request.credentialMode ?? 'harness';
    check(['harness', 'extension'].includes(credentialMode));
    check(harnessCredentialSource(meta.id), 'harness_unavailable');
    check(!config.transfers[connector.id], 'transfer_pending');
    const usingHarness = credentialMode === 'harness';
    if (usingHarness && connector.credentialMode !== 'harness') {
        check(request.confirm === true, 'confirmation_required');
        check(!meta.terms || request.acceptTerms === true, 'terms_required');
    }
    return {...config, connectors: config.connectors.map(entry =>
        entry.id === connector.id ? {...entry, credentialMode} : entry)};
}

async function recoverConnectors(config, context) {
    const metadata = await (context.enumerate ?? enumerateConnectorIdentities)();
    const connectors = new Map(config.connectors.map(entry => [entry.id, entry]));
    for (const {id, providerId} of metadata) {
        if (providerIdForConnector(id) === providerId && !connectors.has(id))
            connectors.set(id, {id, providerId, label: providerMeta(providerId).name, username: ''});
    }
    return {...config, connectors: validatedConnectors([...connectors.values()])};
}

async function captureLoginTicket(provider, context) {
    const borrowed = context.getCredentialGate?.();
    const gate = borrowed ?? (context.gateFactory ?? getDisconnectGate)();
    try {
        return await gate.capture(provider);
    } finally {
        if (!borrowed && context.closeGate !== false)
            await gate.close();
    }
}

function checkCredential(config, connectorId, action, acceptTerms) {
    check(config, 'profile_missing');
    const connector = findConnector(config.connectors, connectorId);
    check(connector.credentialMode !== 'harness', 'borrowed_credential');
    check(!config.transfers[connector.id], 'transfer_pending');
    const meta = providerMeta(connector.providerId);
    if (action === 'key')
        check(meta.auth === 'api-key', 'invalid_key');
    else {
        check(meta.auth === 'oauth-pkce', 'oauth_unavailable');
        check(!meta.terms || config.terms.includes(meta.id) || acceptTerms === true, 'terms_required');
    }
    return meta;
}

export async function runConfigurationOperation(profile, request, context = {}) {
    validateRequest(request);
    const {action, connector, collection} = request;
    const ensureLegacyInactive = context.ensureLegacyInactive ?? assertLegacyInactive;
    if (action === 'vaults') {
        check(request.mode !== 'demo');
        return withRevision(profile, request, async config => ({
            result: action, revision: config?.revision ?? 0,
            collections: await (await (context.openStore ?? openCredentialStore)()).collections(),
        }), context, false);
    }

    if (confirmationActions.includes(action))
        check(request.confirm === true, 'confirmation_required');

    let input;
    let ticket;
    let outcome = action;
    const importingClient = action === 'oauth-client-import';
    const configuringClient = action === 'oauth-client' || importingClient;
    if (['key', 'connect'].includes(action) || configuringClient) {
        check(request.mode !== 'demo');
        const meta = await withRevision(profile, request, async config => {
            await ensureLegacyInactive();
            if (!configuringClient) {
                const provider = checkCredential(config, connector, action, request.acceptTerms);
                if (action === 'connect')
                    ticket = await captureLoginTicket(provider.id, context);
                return provider;
            }
            check(config, 'profile_missing');
            const provider = providerMeta(request.provider ?? findConnector(config.connectors, connector).providerId);
            check(provider?.oauth, 'unknown_provider');
            return provider;
        }, context, false);
        if (action === 'connect') {
            const login = context.login ?? (await import('./guiOAuth.js')).guiLogin;
            input = await login(meta, context);
        } else if (importingClient) {
            const discover = context.discoverOAuthClient ?? (await import('./clientConfigDiscovery.js')).discoverOAuthClient;
            let client = await discover(meta.id, context);
            if (!client?.clientId) {
                // GNOME and Plasma share this file. Keep a complete saved entry
                // without replaying its values through a write or a D-Bus result.
                const {readLocalConfig} = await import('./localConfig.js');
                const stored = readLocalConfig(context.localPath);
                check(!stored.problems.length, 'oauth_config_unsafe');
                const existing = stored.providers[meta.id];
                if (existing?.clientId && (meta.id !== 'antigravity' || existing.clientSecret)) {
                    return withRevision(profile, request, async config => ({
                        result: 'oauth-client-existing', revision: config.revision,
                    }), context, false);
                }
                if (meta.id === 'codex') {
                    client = await discover(meta.id, {...context, publicOnly: true});
                    outcome = 'oauth-client-public';
                }
                check(client?.clientId, 'oauth_client_not_found');
            }
            input = JSON.stringify({...client, clientSecret: client.clientSecret ?? null});
        } else {
            check(context.readInput, 'input_required');
            input = await context.readInput(action);
            check(typeof input === 'string');
        }
    }

    return withRevision(profile, request, async config => {
        check(config, 'profile_missing');
        if (request.mode !== 'demo')
            await ensureLegacyInactive();
        const options = {...context, profile, leaseHeld: true, collection, acceptTerms: request.acceptTerms === true,
            assertLegacyInactive: async () => {}, ensureLegacyInactive: async () => {}};
        if (request.mode === 'demo') {
            check(['remove', 'remove-all'].includes(action));
            await profile.update(current => demoRemove(current, request));
        } else if (configuringClient) {
            const id = request.provider ?? findConnector(config.connectors, connector).providerId;
            const write = context.writeOAuthClient ?? (await import('./guiOAuth.js')).writeOAuthClient;
            const publicClient = outcome === 'oauth-client-public';
            if (await write(id, input, {...context, preserveExisting: publicClient}) === false && publicClient)
                return {result: 'oauth-client-existing', revision: config.revision};
            await profile.update(current => current);
        } else if (action === 'harness') {
            await profile.update(current => setHarnessMode(current, request));
        } else if (action === 'recover') {
            const next = await recoverConnectors(config, context);
            await profile.update(() => next);
        } else if (action === 'bind') {
            await bindLiveCredential(connector, collection, options);
        } else if (action === 'remove-all') {
            check(Object.keys(config.transfers).length === 0, 'transfer_pending');
            for (const entry of config.connectors)
                await editAccount('remove', entry.id, {...options, removeHarnessConnector: true});
        } else {
            check(credentialActions.includes(action));
            await editAccount(action, connector, {...options, removeHarnessConnector: action === 'remove',
                key: action === 'key' ? input : undefined, login: action === 'connect' ? async () => input : undefined, ticket});
        }
        const configuration = await readConfiguration(profile, context.mode ?? null);
        const usedConnector = (credentialActions.includes(action) && action !== 'remove-all') || action === 'harness';
        return {result: outcome, revision: configuration.revision, configuration, ...(usedConnector ? {connector} : {})};
    }, context);
}
