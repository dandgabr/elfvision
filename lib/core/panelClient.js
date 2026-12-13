import {credentialStateForIssue, REASONS, STATES, QUOTA_AVAILABILITY, LIMITS_STATUS, normalizeConfiguredLimits} from './contract.js';
import {safeText} from './text.js';
import {providerMeta} from './providerRegistry.js';

const actions = new Set(['threshold', 'connection', 'summary']);
const freshness = new Set(['fresh', 'stale', 'cached', 'expired']);
const timestamp = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? Date.parse(value) : null;
const decimal = value => typeof value === 'string' && /^-?\d+(\.\d+)?(e[+-]?\d+)?$/i.test(value) &&
    Number.isFinite(Number(value)) ? Number(value) : null;

function metricForPanel(metric, index) {
    const {kind, window} = metric ?? {};
    const percentUsed = Number.isFinite(metric?.percentUsed) && metric.percentUsed >= 0 &&
        metric.percentUsed <= 100 ? metric.percentUsed : null;
    const resetsAt = timestamp(metric?.resetsAt);
    const pool = metric?.pool;
    const base = {id: safeText(metric?.id, 64) || `m${index}`, kind, window, percentUsed,
        windowSecs: Number.isFinite(metric?.windowSecs) && metric.windowSecs > 0 ? metric.windowSecs : 0,
        ...(typeof pool?.id === 'string' && pool.id && typeof pool.name === 'string' ?
            {pool: {id: safeText(pool.id, 64), name: safeText(pool.name, 64), short: safeText(pool.short, 8)}} : {}),
        ...(metric?.basis === 'allowance' ? {basis: 'allowance'} : {}),
        ...(resetsAt !== null ? {resetsAt} : {})};
    if (kind === 'percent')
        return percentUsed === null ? null : base;
    if (!['money', 'spend'].includes(kind))
        return null;
    const amount = decimal(metric.amount);
    const limit = decimal(metric.limit);
    if (amount === null || !/^[A-Z]{3}$/.test(metric.currency ?? ''))
        return null;
    return {...base, currency: metric.currency, ...(kind === 'spend' ? {amount, limit} : {balance: amount, budget: limit})};
}

export function createPanelModel({refresh, notify}) {
    let entries = [];
    let rows = [];
    let alerts = null;
    let labels = new Map();
    let lastUpdateMs = null;
    let state = 'connecting';
    let receipt = null;
    let closed = false;
    let generation = 0;
    const listeners = new Set();
    const publish = () => listeners.forEach(listener => listener());
    return {
        get state() { return state; },
        get receipt() { return receipt; },
        get lastUpdateMs() { return lastUpdateMs; },
        get synced() { return state === 'ready'; },
        get canRefresh() { return !closed && state === 'ready'; },
        connectorEntries: () => entries,
        providerIds: () => entries.filter(entry => !entry.paused).map(entry => entry.id),
        snapshots: () => rows,
        setLabels(connectors) {
            if (closed)
                return;
            labels = new Map(connectors.map(entry => [entry.id, safeText(entry.label, 64)]));
            entries = entries.map(entry => ({...entry, label: labels.get(entry.id) ?? ''}));
            publish();
        },
        subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
        async refresh() {
            if (!this.canRefresh)
                return;
            const current = generation;
            try {
                const result = await refresh();
                if (!closed && current === generation)
                    receipt = ['accepted', 'grouped', 'limited'].includes(result?.result) ? result.result : 'failed';
            } catch {
                if (!closed && current === generation)
                    receipt = 'failed';
            }
            if (!closed)
                publish();
        },
        observe(snapshot) {
            if (closed)
                return;
            if (snapshot.error || !Array.isArray(snapshot.connectors)) {
                generation++;
                state = snapshot.error ?? 'ipc_incompatible';
                receipt = null;
                alerts = null;
                rows = rows.map(row => ({...row, source: {...row.source, kind: 'stale'}}));
                publish();
                return;
            }
            const known = new Set();
            const valid = snapshot.connectors.slice(0, 32).filter(entry => {
                if (!entry || typeof entry.id !== 'string' || !/^[a-z0-9-]{1,128}$/.test(entry.id) ||
                    !providerMeta(entry.providerId) || known.has(entry.id) || !Array.isArray(entry.metrics))
                    return false;
                known.add(entry.id);
                return true;
            });
            entries = valid.map(entry => ({id: entry.id, providerId: entry.providerId,
                label: labels.get(entry.id) ?? '', paused: entry.state === 'paused'}));
            rows = valid.flatMap(entry => {
                const credentialState = credentialStateForIssue(entry.credentialState);
                if (entry.state === 'paused' || (entry.state === 'pending' && !credentialState))
                    return [];
                const fetchedAt = timestamp(entry.fetchedAt);
                const dataRefreshedAt = timestamp(entry.dataRefreshedAt);
                const configuredLimits = entry.freshness === 'expired' ? [] : normalizeConfiguredLimits(entry.configuredLimits);
                const rowState = entry.state === 'pending' ? 'auth_required' : entry.state;
                return [{id: entry.id, providerId: entry.providerId, name: providerMeta(entry.providerId).name,
                    state: STATES.includes(rowState) ? rowState : 'provider_changed',
                    ...(dataRefreshedAt !== null && entry.freshness !== 'expired' ? {dataRefreshedAt} : {}),
                    ...(configuredLimits.length ? {configuredLimits} : {}),
                    ...(entry.limitsTruncated === true && configuredLimits.length ? {limitsTruncated: true} : {}),
                    ...(QUOTA_AVAILABILITY.includes(entry.quotaAvailability) ? {quotaAvailability: entry.quotaAvailability} : {}),
                    ...(LIMITS_STATUS.includes(entry.limitsStatus) ? {limitsStatus: entry.limitsStatus} : {}),
                    ...(REASONS.includes(entry.reason) ? {reason: entry.reason} : {}),
                    ...(credentialState ? {credentialState, reason: credentialState === 'credential_missing' ? 'no_key' : 'keyring'} : {}),
                    source: {kind: freshness.has(entry.freshness) && entry.freshness !== 'expired' ? entry.freshness : 'stale', fetchedAt},
                    metrics: entry.freshness === 'expired' ? [] : entry.metrics.slice(0, 16).map(metricForPanel).filter(Boolean)}];
            });
            lastUpdateMs = rows.reduce((last, row) => Math.max(last, row.source.fetchedAt ?? 0), 0) || null;
            const next = new Set();
            for (const event of Array.isArray(snapshot.alerts) ? snapshot.alerts.slice(0, 10) : []) {
                if (!event || !actions.has(event.kind) || timestamp(event.at) === null ||
                    (event.connector !== undefined && !known.has(event.connector)))
                    continue;
                const key = JSON.stringify([event.kind, event.connector, event.level, event.at]);
                if (alerts && !alerts.has(key) && !next.has(key))
                    notify(event);
                next.add(key);
            }
            alerts = next;
            receipt = null;
            state = 'ready';
            publish();
        },
        close() { closed = true; listeners.clear(); },
    };
}
