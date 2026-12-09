import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {MAX_CACHE_BYTES, MAX_METRICS, MAX_SNAPSHOTS, parseCache, serializeCache} from '../core/cache.js';
import {applyFreshness, credentialStateForIssue, REASONS} from '../core/contract.js';
import {safeText} from '../core/text.js';
import {PollScheduler} from '../core/scheduler.js';
import {createDemoProviders} from '../providers/demo.js';
import {ensurePrivateDirectory, fileAsync, replaceFile} from './disconnectStore.js';
import {glibTimers} from './timers.js';
import {openPortableProfile} from './portableProfile.js';

Gio._promisify(Gio.File.prototype, 'load_contents_async', 'load_contents_finish');

const profile = 'default';

function isoDate(milliseconds) {
    if (!Number.isFinite(milliseconds))
        return null;
    const date = new Date(milliseconds);
    return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function publicMetric(metric) {
    const common = {kind: metric.kind, window: metric.window, resetsAt: isoDate(metric.resetsAt),
        ...(metric.id ? {id: safeText(metric.id, 64)} : {}),
        ...(metric.windowSecs > 0 ? {windowSecs: metric.windowSecs} : {}),
        ...(metric.pool ? {pool: {id: safeText(metric.pool.id, 64), name: safeText(metric.pool.name, 64),
            short: safeText(metric.pool.short, 8)}} : {}),
        ...(metric.basis === 'allowance' ? {basis: 'allowance'} : {})};
    if (metric.kind === 'percent')
        return {...common, percentUsed: metric.percentUsed};
    const limit = metric.kind === 'spend' ? metric.limit : metric.budget;
    return {...common, amount: String(metric.kind === 'spend' ? metric.amount : metric.balance),
        currency: /^[A-Z]{3}$/.test(metric.currency) ? metric.currency : null,
        limit: Number.isFinite(limit) && limit > 0 ? String(limit) : null, percentUsed: metric.percentUsed ?? null};
}

export async function loadSnapshotCache(file) {
    try {
        const info = await fileAsync(file, 'query_info',
            ['standard::size,standard::type', Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS]);
        if (info.get_file_type() !== Gio.FileType.REGULAR || info.get_size() > MAX_CACHE_BYTES)
            throw new Error('Invalid demo cache');
        const [contents] = await file.load_contents_async(null);
        if (contents.length > MAX_CACHE_BYTES)
            throw new Error('Invalid demo cache');
        const {snapshots, problems} = parseCache(new TextDecoder().decode(contents));
        if (problems.length)
            throw new Error('Invalid demo cache');
        return snapshots;
    } catch (error) {
        if (error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND))
            return [];
        throw error;
    }
}

async function drain(providers) {
    const results = await Promise.allSettled(providers.map(async provider => provider.dispose?.()));
    if (results.some(result => result.status === 'rejected'))
        throw new Error('Provider drain failed');
}

export async function collectSnapshotCache(providers, directory, file, {paused = new Set()} = {}) {
    const scheduler = new PollScheduler({timers: glibTimers, onSnapshot: () => {}});
    try {
        providers.forEach(provider => scheduler.add(provider));
        const cached = await loadSnapshotCache(file);
        cached.forEach(row => scheduler.seed(row));
        await scheduler.refresh();
        const collected = scheduler.snapshots();
        if (collected.length !== providers.length)
            throw new Error('Incomplete collection');
        const snapshots = [...collected, ...cached.filter(row => paused.has(row.id))];
        await ensurePrivateDirectory(directory);
        await replaceFile(file, serializeCache(snapshots, Date.now()));
        return snapshots;
    } finally {
        scheduler.stop();
        await drain(providers);
    }
}

export function publicSnapshot(snapshots, providers, mode, profileId) {
    const byId = new Map(providers.map(provider => [provider.id, provider]));
    const relevant = snapshots.filter(row => byId.has(row.id));
    if (relevant.length > MAX_SNAPSHOTS || relevant.some(row => row.metrics.length > MAX_METRICS))
        throw Object.assign(new Error('Snapshot limit exceeded'), {code: 'snapshot_too_large'});
    const connectors = relevant.map(row => {
        const provider = byId.get(row.id);
        const aged = applyFreshness(row, Date.now(), provider.intervalMs);
        const credentialState = provider.credentialIssue
            ? credentialStateForIssue(provider.credentialIssue) ?? 'unavailable'
            : credentialStateForIssue(aged.credentialState) ??
                (aged.reason === 'keyring' ? 'unavailable' : aged.reason === 'no_key' ? 'credential_missing' : null);
        return {id: row.id, providerId: provider.providerId ?? row.id,
            state: provider.paused ? 'paused' : provider.credentialIssue ? 'auth_required' : aged.state,
            fetchedAt: isoDate(aged.source.fetchedAt),
            ...(credentialState ? {credentialState} : {}),
            ...(!provider.paused && !provider.credentialIssue && REASONS.includes(aged.reason) ? {reason: aged.reason} : {}),
            freshness: aged.expired ? 'expired' : aged.source.kind,
            metrics: aged.metrics.map(publicMetric)};
    });
    const snapshot = {schemaVersion: 1, profile: profileId, mode, connectors};
    if (new TextEncoder().encode(JSON.stringify(snapshot)).length > MAX_CACHE_BYTES - 512)
        throw Object.assign(new Error('Snapshot size exceeded'), {code: 'snapshot_too_large'});
    return snapshot;
}

export function configuredDemo(config, ids = null) {
    const demo = config?.demo;
    const templates = createDemoProviders(demo?.scenario);
    const intervals = new Map(templates.map(({id, intervalMs}) => [id, intervalMs]));
    const entries = new Map(demo?.connectors.map(item => [item.id, item]));
    const order = demo ? [...new Set([...demo.order, ...entries.keys()])] : [];
    const connectors = demo ? order.map(id => entries.get(id)).filter(Boolean).map(item =>
        ({...item, paused: !demo.connected.includes(item.id), intervalMs: intervals.get(item.providerId)})) :
        templates.map(({id, name, intervalMs}) => ({id, providerId: id, label: name, intervalMs}));
    const providers = connectors.filter(item => !item.paused &&
        (ids === null || ids.includes(item.id))).map(item => {
        const template = (demo ? createDemoProviders(demo.scenario) : templates)
            .find(provider => provider.id === item.providerId);
        return {...template, id: item.id, name: item.label};
    }).filter(provider => typeof provider.fetch === 'function');
    return {providers, connectors, alertRules: config?.alertRules, terminalAlerts: config?.terminalAlerts};
}

export async function runDemoCommand(command, options = {}) {
    const directory = GLib.build_filenamev([GLib.get_user_cache_dir(), 'elfvision', 'demo', profile]);
    const file = Gio.File.new_for_path(GLib.build_filenamev([directory, 'snapshots.json']));
    const store = openPortableProfile();
    if (command === 'status') {
        const {connectors} = options.providers ? {connectors: options.providers} : configuredDemo(await store.load());
        return publicSnapshot(await loadSnapshotCache(file), connectors, 'demo', profile);
    }
    const lease = await store.acquire();
    try {
        const {providers, connectors} = options.providers ? {providers: options.providers, connectors: options.providers}
            : configuredDemo(await store.load());
        const paused = new Set(connectors.filter(connector => connector.paused).map(connector => connector.id));
        const rows = await collectSnapshotCache(providers, directory, file, {paused});
        return publicSnapshot(rows, connectors, 'demo', profile);
    } finally {
        lease.close();
    }
}
