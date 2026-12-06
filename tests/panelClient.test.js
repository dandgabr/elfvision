import {test, assertTrue as assert, assertEqual as equal} from './harness.js';
import {createPanelModel} from '../lib/core/panelClient.js';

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
