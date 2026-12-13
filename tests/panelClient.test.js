import {test, assertTrue as assert, assertEqual as equal} from './harness.js';
import {createPanelModel} from '../lib/core/panelClient.js';
import {cardView} from '../lib/core/viewmodel.js';

test('panel client preserves its last snapshot on outage and rejects late updates after close', () => {
    const seen = [];
    const model = createPanelModel({refresh: async () => ({result: 'accepted'}), notify: event => seen.push(event)});
    const observed = [];
    model.subscribe(() => observed.push(model.state));
    const alert = {kind: 'threshold', connector: 'codex', level: 'warning', at: '2026-12-06T18:00:00Z'};
    const row = {id: 'codex', providerId: 'codex', state: 'ok', freshness: 'fresh', fetchedAt: '2026-12-06T18:00:00Z',
        metrics: [{kind: 'spend', window: 'month', amount: '1.25', limit: '9', currency: 'USD', resetsAt: null}]};
    model.observe({connectors: [row], alerts: [alert]});
    model.observe({connectors: [row], alerts: [alert, {...alert, level: 'critical'}]});
    equal(seen.map(event => event.level), ['critical']);
    equal(model.snapshots()[0].metrics[0].amount, 1.25);
    model.observe({error: 'service_absent'});
    equal(model.snapshots()[0].source.kind, 'stale');
    model.observe({connectors: [row], alerts: [alert]});
    equal(seen.length, 1);
    model.close();
    model.observe({error: 'ipc_incompatible'});
    assert(!observed.includes('ipc_incompatible'));
});

test('panel client preserves pool labels and clears refresh feedback on the next snapshot', async () => {
    const {publicSnapshot} = await import('../lib/services/demoRuntime.js');
    const model = createPanelModel({refresh: async () => ({result: 'accepted'}), notify() {}});
    const now = Date.now();
    const snapshot = publicSnapshot([{id: 'antigravity', state: 'ok', source: {kind: 'fresh', fetchedAt: now},
        metrics: [{id: 'first', kind: 'percent', window: 'session', windowSecs: 18000, percentUsed: 26,
            pool: {id: 'gemini', name: 'Gemini', short: 'GEM'}}]}], [{id: 'antigravity', intervalMs: 300000}], 'demo', 'default');
    model.observe(snapshot);
    const [row] = model.snapshots();
    equal(row.name, 'Antigravity');
    equal(row.metrics[0].pool?.name, 'Gemini');
    await model.refresh();
    equal(model.receipt, 'accepted');
    model.observe(snapshot);
    equal(model.receipt, null);
});

test('Demo snapshots age cached readings at the configured polling interval', async () => {
    const {configuredDemo, publicSnapshot} = await import('../lib/services/demoRuntime.js');
    const id = 'codex';
    const config = {demo: {scenario: 'drift', order: [id], connected: [id],
        connectors: [{id, providerId: id, label: 'Synthetic Codex'}]}};
    for (const [settings, ageMs, expected] of [[null, 11 * 60_000, 'stale'], [config, 25_000, 'stale'], [config, 5_000, 'fresh']]) {
        const rows = [{id, state: 'ok', metrics: [], source: {kind: 'fresh', fetchedAt: Date.now() - ageMs}}];
        const {connectors} = configuredDemo(settings);
        equal(publicSnapshot(rows, connectors, 'demo', 'default').connectors[0].freshness, expected);
    }
});

test('panel client applies local connector labels without replacing provider names', () => {
    const model = createPanelModel({refresh() {}, notify() {}});
    model.observe({connectors: [{id: 'codex', providerId: 'codex', state: 'ok', metrics: []}]});
    let updated = false;
    model.subscribe(() => { updated = true; });
    model.setLabels([{id: 'codex', label: 'Work account'}]);
    assert(updated);
    equal(model.connectorEntries()[0].label, 'Work account');
    equal(model.snapshots()[0].name, 'Codex');
});

test('panel snapshots show specific credential problems and constrain public values', async () => {
    const {publicSnapshot} = await import('../lib/services/demoRuntime.js');
    const rows = [
        ['locked', 'locked', 'Keyring locked'],
        ['credential_missing', 'credential_missing', 'Credential missing'],
        ['credential_unbound', 'credential_unbound', 'Vault binding needed'],
        ['unreadable', 'unreadable', 'Credential unreadable'],
        ['unknown-internal-code', 'unavailable', 'Keyring unavailable'],
    ];
    const providers = rows.map(([credentialIssue], i) => ({id: `codex--${i}`, providerId: 'codex', credentialIssue}));
    const snapshots = providers.map(({id}) => ({id, state: 'auth_required', metrics: [], source: {kind: 'stale'}}));
    const model = createPanelModel({refresh() {}, notify() {}});
    const snapshot = publicSnapshot(snapshots, providers, 'live', 'default');
    equal(snapshot.connectors.map(entry => entry.credentialState), rows.map(([, state]) => state));
    model.observe(snapshot);
    equal(model.snapshots().map(entry => {
        const view = cardView(entry, {nowMs: 0});
        return [view.pill.text, view.configureText];
    }), rows.map(([, , label]) => [`⊘ ${label}`, 'Open Settings']));
    model.observe({connectors: [{...snapshot.connectors[0], credentialState: 'bogus'}]});
    equal(model.snapshots()[0].credentialState, undefined);
    model.observe({connectors: [
        {...snapshot.connectors[1], state: 'pending', credentialState: 'missing'},
        {...snapshot.connectors[2], state: 'pending', credentialState: 'bogus'},
    ]});
    equal(model.snapshots().map(entry => [entry.state, entry.credentialState]), [['auth_required', 'credential_missing']]);
});

test('borrowed credential faults survive a poll and a cache round trip', async () => {
    const {parseCache, serializeCache} = await import('../lib/core/cache.js');
    const {PollScheduler} = await import('../lib/core/scheduler.js');
    const {glibTimers} = await import('../lib/services/timers.js');
    const {createProvider} = await import('../lib/providers/index.js');
    const {publicSnapshot} = await import('../lib/services/demoRuntime.js');
    const gate = {capture: async () => ({}), assertCurrent: async () => {}, registerCanceller: () => () => {}};
    const scheduler = new PollScheduler({timers: glibTimers, onSnapshot() {}});
    const providers = [
        ['codex', 'unreadable'],
        ['antigravity', 'locked'],
        ['command-code', 'missing'],
    ].map(([id, code]) => createProvider(id, {
        gate, credentialMode: () => 'harness',
        deps: {
            createHttp: () => ({request() { throw new Error('Unexpected quota request'); }, dispose() {}}),
            lookupHarnessCredential: async () => { throw Object.assign(new Error('Synthetic credential failure'), {code}); },
        },
    }));
    try {
        providers.forEach(provider => scheduler.add(provider));
        await scheduler.refresh();
        const {snapshots} = parseCache(serializeCache(scheduler.snapshots(), 0));
        const snapshot = publicSnapshot(snapshots, providers, 'live', 'default');
        equal(snapshot.connectors.map(entry => [entry.state, entry.credentialState]), [
            ['network', 'unreadable'], ['network', 'locked'], ['auth_required', 'credential_missing'],
        ]);
    } finally {
        scheduler.stop();
        await Promise.all(providers.map(provider => provider.dispose()));
    }
});

test('billing permission survives the public snapshot for both panels', async () => {
    const {publicSnapshot} = await import('../lib/services/demoRuntime.js');
    const {accountRows} = await import('../desktop/kde/presentation.mjs');
    const row = {id: 'openai-api', state: 'auth_required', reason: 'reporting_permission',
        source: {kind: 'stale', fetchedAt: Date.now()}, metrics: []};
    const snapshot = publicSnapshot([row], [{id: row.id, intervalMs: 300000}], 'live', 'default');
    const model = createPanelModel({refresh: async () => {}});
    model.observe(snapshot);
    equal(accountRows({}, false, snapshot.connectors, true)[0].reason, row.reason);
    equal(model.snapshots()[0].reason, row.reason);
});

test('quota metadata survives the cache and both panels while project changes hide old rate limits', async () => {
    const {publicSnapshot} = await import('../lib/services/demoRuntime.js');
    const {parseCache, serializeCache} = await import('../lib/core/cache.js');
    const {accountRows} = await import('../desktop/kde/presentation.mjs');
    const now = Date.now();
    const limits = [{name: 'Example', unit: 'rpm', value: 10}];
    const source = {kind: 'fresh', fetchedAt: now};
    const dataRefreshedAt = now - 3_600_000;
    const rows = [
        {id: 'anthropic-api', source, metrics: [], dataRefreshedAt, configuredLimits: limits},
        {id: 'openai-api', source, metrics: [], limitsProjectId: 'proj_old', configuredLimits: limits},
    ];
    const cached = parseCache(serializeCache(rows, now)).snapshots;
    const providers = [
        {id: 'anthropic-api', providerId: 'anthropic-api', intervalMs: 300000},
        {id: 'openai-api', providerId: 'openai-api', intervalMs: 300000, projectId: 'proj_new'},
    ];
    const snapshot = publicSnapshot(cached, providers, 'live', 'default');
    const model = createPanelModel({refresh: async () => {}});
    model.observe(snapshot);
    const [gnome, oldProject] = model.snapshots();
    const [plasma] = accountRows({}, false, snapshot.connectors, true);
    equal(gnome.dataRefreshedAt, dataRefreshedAt);
    equal(Date.parse(plasma.dataRefreshedAt), dataRefreshedAt);
    equal(gnome.configuredLimits, limits);
    equal(plasma.configuredLimits, limits);
    assert(!oldProject.configuredLimits);
    providers[1].projectId = 'proj_old';
    equal(publicSnapshot(cached, providers, 'live', 'default').connectors[1].configuredLimits, limits);
});

test('optional rate tables cannot crowd out spend on a full panel snapshot', async () => {
    const {publicSnapshot} = await import('../lib/services/demoRuntime.js');
    const {parseCache, serializeCache} = await import('../lib/core/cache.js');
    const now = Date.now();
    const configuredLimits = Array.from({length: 128}, (_, index) => ({
        name: 'x'.repeat(60) + index, unit: 'rpm', value: 1_000_000,
    }));
    const rows = Array.from({length: 32}, (_, index) => ({
        id: 'openai-api-' + index, state: 'ok', source: {kind: 'fresh', fetchedAt: now},
        metrics: [{kind: 'spend', amount: 10, limit: 20, currency: 'USD', window: 'month'}],
        limitsProjectId: 'proj_test', configuredLimits,
    }));
    const providers = rows.map(({id}) => ({id, providerId: 'openai-api', projectId: 'proj_test', intervalMs: 300000}));
    const {connectors} = publicSnapshot(rows, providers, 'live', 'default');
    equal(connectors.length, 32);
    assert(connectors.every(row => row.metrics[0].amount === '10' && row.limitsTruncated && row.configuredLimits.length < 128));
    const {snapshots} = parseCache(serializeCache(rows, now));
    equal(snapshots.length, 32);
    assert(snapshots.every(row => row.metrics[0].amount === 10 && row.limitsTruncated && row.configuredLimits.length < 128));
});
