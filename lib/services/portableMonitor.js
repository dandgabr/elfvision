import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import System from 'system';

import {serializeCache} from '../core/cache.js';
import {evaluate, normalizeAlertSettings, RESUME_GRACE_MS} from '../core/alerts.js';
import {QuotaController} from './controller.js';
import {configuredDemo, loadSnapshotCache, publicSnapshot} from './demoRuntime.js';
import {ensurePrivateDirectory, replaceFile} from './disconnectStore.js';
import {openPortableProfile} from './portableProfile.js';
import {AlertStore} from './alertStore.js';
import {PowerWatcher} from './power.js';

async function demoRuntime(profile) {
    const lease = await profile.acquire();
    const directory = GLib.build_filenamev([GLib.get_user_cache_dir(), 'elfvision', 'demo', 'default']);
    const file = Gio.File.new_for_path(GLib.build_filenamev([directory, 'snapshots.json']));
    const reconfigure = async (ids = null) => configuredDemo(await profile.load(), ids);
    try {
        return {directory, file, ...await reconfigure(), reconfigure, profileId: 'default', mode: 'demo',
            close: () => lease.close()};
    } catch (error) {
        await lease.close();
        throw error;
    }
}

export async function openPortableMonitor({demo = false, poll = true, profile = openPortableProfile(), closeGate = true, runtimeFactory} = {}) {
    const runtime = runtimeFactory ? await runtimeFactory() : demo ? await demoRuntime(profile) :
        await (await import('./liveRuntime.js')).openLiveRuntime({profile, closeGate});
    let controller;
    let closePromise;
    let power;
    let alertTick = 0;
    let resumeTimer = 0;
    let unsubscribeAlerts;
    try {
        const {directory, file, providers, profileId, mode} = runtime;
        let {connectors, terminalAlerts} = runtime;
        const previous = await loadSnapshotCache(file);
        let paused = new Set(connectors.filter(connector => connector.paused).map(connector => connector.id));
        const retained = new Map(previous.filter(row => paused.has(row.id)).map(row => [row.id, row]));
        const load = async () => ({snapshots: previous, problems: []});
        let pendingWrite = Promise.resolve();
        const save = rows => {
            const serialized = serializeCache([...rows.filter(row => !paused.has(row.id)), ...retained.values()], Date.now());
            const result = pendingWrite.then(async () => {
                await ensurePrivateDirectory(directory);
                await replaceFile(file, serialized);
            });
            pendingWrite = result.catch(() => {});
            return result;
        };
        controller = new QuotaController({providers, cache: {load, save}, order: connectors.map(connector => connector.id)});
        const alertStore = new AlertStore(directory, {gate: null});
        let {state} = await alertStore.load();
        let alertRules = normalizeAlertSettings(runtime.alertRules);
        const alerts = [];
        const alertListeners = new Set();
        let quietUntil = 0;
        let alertDirty = false;
        const evaluateAlert = row => {
            const now = Date.now();
            const result = evaluate({snapshot: row, state, settings: alertRules,
                intervalMs: controller.intervalOf(row.id), now, quietUntil});
            state = result.state;
            alertDirty = true;
            if (terminalAlerts !== false && result.events.length) {
                for (const event of result.events)
                    alerts.push({kind: event.kind, ...(event.providerId ? {connector: event.providerId} : {}),
                        ...(event.level ? {level: event.level} : {}), at: new Date(now).toISOString()});
                alerts.splice(0, Math.max(0, alerts.length - 10));
                alertListeners.forEach(listener => listener());
            }
        };
        unsubscribeAlerts = controller.subscribeChanges(({next}) => { if (next) evaluateAlert(next); });
        controller.markSynced();
        await controller.start({poll});
        if (poll) {
            alertTick = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 60, () => {
                controller.snapshots().forEach(evaluateAlert);
                return GLib.SOURCE_CONTINUE;
            });
            if (mode === 'live') {
                power = new PowerWatcher({onResume: () => {
                    quietUntil = Date.now() + RESUME_GRACE_MS;
                    if (resumeTimer)
                        GLib.source_remove(resumeTimer);
                    resumeTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, GLib.random_int_range(4000, 8000), () => {
                        resumeTimer = 0;
                        controller.refresh().catch(() => {});
                        return GLib.SOURCE_REMOVE;
                    });
                }});
                power.start().catch(() => {});
            }
        }
        const close = () => closePromise ??= (async () => {
            const deadline = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 60, () => {
                // Exit with the lease held; the kernel releases it after all threads stop.
                System.exit(1);
                return GLib.SOURCE_REMOVE;
            });
            try {
                unsubscribeAlerts();
                power?.stop();
                if (resumeTimer)
                    GLib.source_remove(resumeTimer);
                if (alertTick)
                    GLib.source_remove(alertTick);
                const results = await controller.stop();
                if (alertDirty)
                    await alertStore.save(state);
                if (results.some(result => result.status === 'rejected'))
                    throw new Error('Monitor drain or cache commit failed');
            } finally {
                try { await runtime.close(); } finally { GLib.source_remove(deadline); }
            }
        })();
        const snapshot = () => {
            const current = new Map([...retained, ...controller.snapshots().map(row => [row.id, row])]);
            const rows = connectors.map(({id}) => current.get(id) ??
                {id, state: 'pending', source: {kind: 'stale'}, metrics: []});
            const snapshot = publicSnapshot(rows, connectors, mode, profileId);
            return alerts.length ? {...snapshot, alerts: [...alerts]} : snapshot;
        };
        let knownProviders = providers.map(provider => provider.id);
        async function drain(ids) {
            const retiring = ids === null ? knownProviders : ids;
            const current = controller.snapshots();
            for (const row of current) {
                if (retiring.includes(row.id))
                    retained.set(row.id, row);
            }
            const deadline = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 60, () => {
                System.exit(1);
                return GLib.SOURCE_REMOVE;
            });
            try {
                const results = await Promise.allSettled(retiring.map(id => controller.removeProvider(id, {retain: true})));
                if (results.some(result => result.status === 'rejected'))
                    throw new Error('Connector drain failed');
            } finally {
                GLib.source_remove(deadline);
            }
        }
        async function reconfigure(ids) {
            const next = await runtime.reconfigure(ids);
            alertRules = normalizeAlertSettings(next.alertRules);
            terminalAlerts = next.terminalAlerts;
            const previouslyActive = new Set(knownProviders);
            connectors = next.connectors;
            paused = new Set(connectors.filter(connector => connector.paused).map(connector => connector.id));
            const order = connectors.map(connector => connector.id);
            for (const id of retained.keys()) {
                if (!paused.has(id))
                    retained.delete(id);
            }
            knownProviders = connectors.filter(connector => !connector.paused).map(connector => connector.id);
            const newProviders = new Map(next.providers.map(provider => [provider.id, provider]));
            // A resumed or newly recovered connector did not have a provider before the edit.
            const wanted = knownProviders.filter(id => previouslyActive.has(id) || newProviders.has(id));
            controller.sync(wanted, id => newProviders.get(id), order);
            for (const listener of alertListeners)
                listener();
            await save(controller.snapshots());
        }
        const retryable = () => connectors.filter(connector => !connector.paused &&
            ['locked', 'unavailable', 'owner_changed'].includes(connector.credentialIssue)).map(({id}) => id);
        async function retryCredentials() {
            const ids = retryable();
            if (ids.length) {
                await drain(ids);
                await reconfigure(ids);
            }
            return retryable().length > 0;
        }
        return {snapshot, drain, reconfigure, retryCredentials, hasRetryableCredentials: () => retryable().length > 0,
            credentialGate: runtime.credentialGate, subscribe(listener) {
            const off = controller.subscribe(listener);
            alertListeners.add(listener);
            return () => { off(); alertListeners.delete(listener); };
        },
            refresh: () => closePromise ? Promise.reject(new Error('Monitor closing')) : controller.refresh(), close};
    } catch (error) {
        try { await controller?.stop({flush: false}); } finally { await runtime.close(); }
        throw error;
    }
}
