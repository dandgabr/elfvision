import {assertEqual, test} from './harness.js';
import {
    accountRows, cardExpanded, cardMetrics, headlineMetric, indicatorFit, indicatorProjection,
    latestReading, popupRows, preferredMetric, quotaSeverity,
} from '../desktop/kde/presentation.mjs';

test('Plasma presentation keeps configured account order and matches readings by id', () => {
    const config = {profile: 'profile', connectors: [
        {id: 'work', providerId: 'codex', label: 'Work', paused: false, credentialState: 'bound'},
        {id: 'home', providerId: 'codex', label: 'Home', paused: true},
        {id: 'other', providerId: 'claude', label: 'Other', credentialState: 'credential_unbound'},
    ], providers: [{id: 'codex', name: 'Codex'}]};
    const rows = accountRows(config, false, [
        {id: 'home', state: 'ok', metrics: []},
        {id: 'work', state: 'network', credentialState: 'credential_unreadable', metrics: []},
        {id: 'orphan', state: 'ok', metrics: []},
    ], true);
    assertEqual(rows.map(({id, label, state, credentialState}) => [id, label, state, credentialState]), [
        ['work', 'Work', 'network', 'credential_unreadable'],
        ['home', 'Home', 'paused', ''],
        ['other', 'Other', 'auth_required', 'credential_unbound'],
    ]);
    assertEqual(accountRows({}, false, [{id: 'legacy', providerId: 'codex'}], true).map(({id}) => id), ['legacy']);
    assertEqual(accountRows(config, true, [{id: 'sample', providerId: 'codex'}], true).map(({id}) => id), ['sample']);
    const [offline] = accountRows(config, false, [{id: 'work', state: 'ok', freshness: 'fresh'}], false);
    assertEqual(offline.freshness, 'stale');
    const [expired] = accountRows(config, false, [{id: 'work', state: 'ok', freshness: 'fresh',
        fetchedAt: '2026-12-08T10:00:00Z', metrics: [{kind: 'percent', percentUsed: 90}]}], false,
    Date.parse('2026-12-09T10:00:00Z'));
    assertEqual([expired.freshness, expired.metrics.length], ['expired', 0]);
    const [sequence] = accountRows({...config, connectors: {0: config.connectors[0], length: 1}}, false,
        [{id: 'work', state: 'ok', metrics: {0: {percentUsed: 40}, length: 1}}], true);
    assertEqual([sequence.label, sequence.metrics[0].percentUsed], ['Work', 40]);
});

test('Plasma presentation ranks comparable windows and keeps unbounded money separate', () => {
    const spend = {kind: 'spend', window: 'month', amount: '12.50', currency: 'USD'};
    const week = {kind: 'percent', window: 'week', windowSecs: 604800, percentUsed: 82};
    const session = {kind: 'percent', window: 'session', windowSecs: 18000, percentUsed: 82};
    assertEqual(headlineMetric([spend, week, session]), session);
    assertEqual(headlineMetric([week, {...session, percentUsed: 80}],
        {thresholds: {session: {percent: 80}}}).window, 'session');
    assertEqual(headlineMetric([spend]), spend);
    assertEqual(quotaSeverity(session, {thresholds: {session: {percent: 81}}}), 'critical');
    assertEqual(quotaSeverity(spend, {}), 'ok');
    assertEqual(quotaSeverity(session, {}, true), 'ok');
    assertEqual(latestReading([{fetchedAt: 'invalid'}, {fetchedAt: '2026-12-08T12:00:00Z'}]), Date.parse('2026-12-08T12:00:00Z'));
});

test('Plasma cards show session before week regardless of usage or input order', () => {
    const session = {kind: 'percent', window: 'session', percentUsed: 23};
    const week = {kind: 'percent', window: 'week', percentUsed: 97};
    const weekOnly = {kind: 'percent', window: 'week', percentUsed: 40};
    const spend = {kind: 'spend', window: 'month', amount: '12.50', currency: 'USD'};
    for (const metrics of [[week, spend, session], [session, week, spend]]) {
        assertEqual(cardMetrics(metrics), [session, week, spend]);
        assertEqual(headlineMetric(metrics), week);
    }
    assertEqual(cardMetrics([spend, weekOnly]), [weekOnly, spend]);
    assertEqual(cardMetrics([spend]), [spend]);
    assertEqual(cardMetrics([]), []);
});

const healthyRow = (id, ...metrics) => ({id, label: id, providerId: 'codex', state: 'ok', freshness: 'fresh', metrics});
const quota = (window, percentUsed) => ({kind: 'percent', window, percentUsed});

test('Plasma indicator ranks connector IDs by quota urgency independently from the selected metric', () => {
    const rows = [
        healthyRow('work', quota('session', 15), quota('week', 99)),
        healthyRow('home', quota('session', 81)),
        {...healthyRow('paused', quota('session', 100)), state: 'paused'},
        {...healthyRow('offline', quota('week', 100)), freshness: 'stale'},
        {...healthyRow('error'), state: 'network'},
        healthyRow('same', quota('session', 81)),
        healthyRow('new', quota('week', 4)),
    ];
    const result = indicatorProjection({rows, rules: {}, selection: [], count: 30, metricPreference: 'session'});
    assertEqual(result.items.map(({row, severity, metric}) => [row.id, severity, metric?.percentUsed]), [
        ['work', 'critical', 15], ['home', 'warning', 81], ['same', 'warning', 81], ['error', 'ok', undefined],
        ['new', 'ok', 4],
    ]);
    assertEqual(result.activeCount, 6);
});

test('Plasma indicator keeps manual selection in ID order and falls back when all selected IDs disappear', () => {
    const rows = [healthyRow('one', quota('session', 99)), healthyRow('two', quota('session', 30)),
        {...healthyRow('paused'), state: 'paused'}, healthyRow('three', quota('week', 90))];
    const selected = indicatorProjection({rows, selection: '["two","two","deleted","paused","three"]', count: 3});
    assertEqual(selected.items.map(({row}) => row.id), ['two', 'three']);
    assertEqual(selected.activeCount, 3);
    const fallback = indicatorProjection({rows, selection: ['deleted', 'paused'], count: 0});
    assertEqual(fallback.items.map(({row}) => row.id), ['one']);
});

test('Plasma indicator fits measured items and counts every active connector outside them', () => {
    const items = [{full: 90, compact: 30}, {full: 80, compact: 30}, {full: 89, compact: 30}];
    const overflow = [0, 16, 16, 16, 16, 16];
    assertEqual(indicatorFit(items, 5, 'auto', 130, 4, overflow), {count: 3, compact: true, overflow: 2, width: 118});
    assertEqual(indicatorFit(items, 5, 'never', 130, 4, overflow), {count: 1, compact: false, overflow: 4, width: 110});
    assertEqual(indicatorFit(items, 5, 'always', 40, 4, overflow), {count: 0, compact: false, overflow: 5, width: 0});
});

test('Plasma popup honors saved ID order while preserving paused accounts and appending new ones', () => {
    const rows = [healthyRow('one'), {...healthyRow('two'), state: 'paused'},
        healthyRow('three'), healthyRow('four')];
    assertEqual(popupRows(rows, '["three","removed","two","three"]', '["one"]').map(({id}) => id), ['three', 'two', 'four']);
    assertEqual(popupRows(rows, ['two'], ['one', 'two', 'three', 'four']), []);
});

test('Plasma popup highlights the preferred window in chronological order and covers 0%, 100%, pools and spend', () => {
    const week = quota('week', 100);
    const session = quota('session', 0);
    const pool = {...quota('week', 5), pool: {name: 'Synthetic pool'}};
    const spend = {kind: 'spend', window: 'month', amount: '12.50', currency: 'USD'};
    const metrics = [week, spend, session, pool];
    assertEqual(preferredMetric(metrics, {}, 'week'), week);
    assertEqual(preferredMetric(metrics, {}, 'session'), session);
    assertEqual(preferredMetric(metrics, {thresholds: {session: {percent: 0}}}, 'most-used'), week);
    assertEqual(preferredMetric([spend], {}, 'session'), spend);
    assertEqual(cardMetrics(metrics), [session, week, pool, spend]);
});

test('Plasma popup manual disclosure survives data refresh until connector attention changes', () => {
    assertEqual(cardExpanded(true, true, 'ok:critical', null), true);
    assertEqual(cardExpanded(true, true, 'ok:critical', {state: 'ok:critical', expanded: false}), false);
    assertEqual(cardExpanded(true, true, 'network:ok', {state: 'ok:critical', expanded: false}), true);
    assertEqual(cardExpanded(false, true, 'network:ok', null), false);
    assertEqual(cardExpanded(false, false, 'ok:ok', {state: 'ok:ok', expanded: true}), true);
});

test('Plasma Gemini quotas group model rows by tier and location without misreporting missing or conflicting limits', async () => {
    const {geminiLimitGroups} = await import('../desktop/kde/presentation.mjs');
    const groups = geminiLimitGroups([
        {name: 'gemini-b · free tier', unit: 'rpm', value: 10},
        {name: 'gemini-a · free tier', unit: 'rpm', value: 0},
        {name: 'gemini-a · free tier', unit: 'rpm', value: 0},
        {name: 'gemini-a · free tier', unit: 'rpm', value: 5},
        {name: 'gemini-a · free tier', unit: 'itpm', value: 4000},
        {name: 'Truncated legacy label', unit: 'rpd', value: 67, model: 'gemini-a', tier: 'paid tier 1', location: 'us'},
        {name: 'gemini-a · paid tier 1 · eu', unit: 'rpd', value: 70},
        {name: 'free tier · us', unit: 'rpd', value: 3},
    ]);
    assertEqual(groups.map(group => [group.tier, group.location]), [
        ['free tier', ''], ['free tier', 'us'], ['paid tier 1', 'eu'], ['paid tier 1', 'us'],
    ]);
    assertEqual(groups[0].rows.map(row => [row.model, row.rpm, row.itpm, row.rpd]), [
        ['gemini-a', [0, 5], [4000], []], ['gemini-b', [10], [], []],
    ]);
    assertEqual(groups[1].rows[0].model, '');
    assertEqual(groups[3].rows[0].rpd, [67]);
    assertEqual(groups[3].rows[0].model, 'gemini-a');
});
