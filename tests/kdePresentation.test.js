import {assertEqual, test} from './harness.js';
import {accountRows, cardMetrics, headlineMetric, latestReading, quotaSeverity} from '../desktop/kde/presentation.mjs';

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
