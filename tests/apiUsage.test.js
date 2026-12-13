import {test, assertEqual, assertTrue} from './harness.js';
import {createApiUsageProvider} from '../lib/providers/apiUsage.js';
import {createOAuthUsageProvider} from '../lib/providers/oauthUsage.js';
import {parseCostPage} from '../lib/core/apiUsage.js';

const NOW = Date.parse('2026-10-08T12:00:00Z');
const NEXT = Date.parse('2026-11-01T00:00:00Z');
const KEY = 'synthetic-key';
const reply = (json, status = 200, retryAfter = null) => ({json, status, retryAfter});
const cost = (amount, currency = 'usd', more = false, page = null) => ({data: [{results: [{amount: {value: amount, currency}}]}], has_more: more, next_page: page});
const anthropic = amount => ({data: [{cost: {amount, currency: 'USD'}}], has_more: false, next_page: null});
async function failure(promise) {
    try { await promise; } catch (error) { return error; }
    throw new Error('expected failure');
}
function setup(id, replies, extra = {}) {
    const sent = [];
    let disposed = 0;
    const http = {request: async (url, options) => {
        sent.push({url, ...options});
        const next = replies.shift();
        if (typeof next === 'function') return next();
        if (next instanceof Error) throw next;
        if (!next) throw new Error('unexpected request');
        return next;
    }, dispose: () => disposed++};
    const provider = createApiUsageProvider({id, name: id, http, getKey: async () => KEY, now: () => NOW, ...extra});
    return {provider, sent, disposed: () => disposed};
}

test('API usage: dollars and decimal cents differ and missing amounts never become zero', async () => {
    assertEqual(parseCostPage('openai-api', cost(12.34)).amount, 12.34);
    assertEqual(parseCostPage('anthropic-api', anthropic('1234.5')).amount, 12.345);
    assertEqual(parseCostPage('openai-api', cost(0)).amount, 0);
    assertEqual(parseCostPage('openai-api', {data: [], has_more: false, next_page: null}).amount, 0);
    for (const body of [cost(null), cost(-1), cost('12'), cost(1, 'eur'), {data: [{}]}, {}])
        assertEqual((await failure(Promise.resolve().then(() => parseCostPage('openai-api', body)))).code, 'provider_changed');
    for (const value of [null, '', 'NaN', '-2', '1e3', 12])
        assertEqual((await failure(Promise.resolve().then(() => parseCostPage('anthropic-api', anthropic(value))))).code, 'provider_changed');
});

test('API usage: OpenAI paginates costs then converts optional spend limit cents', async () => {
    const t = setup('openai-api', [reply(cost(2, 'usd', true, 'next/+')), reply(cost(3)), reply({threshold_amount: 10000, currency: 'USD', interval: 'month', enforcement: {status: 'enforcing'}})]);
    assertEqual(await t.provider.fetch(), {metrics: [{id: 'api-spend', kind: 'spend', amount: 5, currency: 'USD', window: 'month', resetsAt: NEXT, limit: 100}]});
    assertTrue(t.sent[0].url.includes('start_time=1790812800&end_time=1791460800&bucket_width=1d&limit=31'));
    assertTrue(t.sent[1].url.endsWith('&page=next%2F%2B'));
    assertTrue(t.sent.every(request => request.method === 'GET' && request.maxBytes === 1024 * 1024 && !request.url.includes(KEY)));
    assertEqual(t.sent[0].headers.Authorization, `Bearer ${KEY}`);
    const optional = setup('openai-api', [reply(cost(0)), reply(null, 404)]);
    assertEqual((await optional.provider.fetch()).metrics[0].amount, 0);
    assertTrue(!('limit' in (await setup('openai-api', [reply(cost(1)), reply({threshold_amount: 0, currency: 'USD', interval: 'month'})]).provider.fetch()).metrics[0]));
    const inactive = setup('openai-api', [reply(cost(3)), reply({threshold_amount: 10000, currency: 'USD', interval: 'month', enforcement: {status: 'inactive'}})]);
    assertTrue(!('limit' in (await inactive.provider.fetch()).metrics[0]));
});

test('API usage: Anthropic uses administrative headers and fractional cents', async () => {
    const t = setup('anthropic-api', [reply({...anthropic('100'), has_more: true, next_page: 'two'}), reply(anthropic('23.4'))]);
    assertEqual((await t.provider.fetch()).metrics, [{id: 'api-spend', kind: 'spend', amount: 1.234, currency: 'USD', window: 'month', resetsAt: NEXT}]);
    assertTrue(t.sent[0].url.includes('starting_at=2026-10-01T00%3A00%3A00.000Z&ending_at=2026-10-08T12%3A00%3A00.000Z'));
    assertTrue(t.sent[0].url.startsWith('https://api.anthropic.com/v1/organizations/analytics/cost?'));
    assertTrue(t.sent[1].url.endsWith('&page=two'));
    assertEqual(t.sent[0].headers, {'x-api-key': KEY, 'anthropic-version': '2026-10-21',
        'anthropic-beta': 'analytics-usage-cost-2026-08-24'});
});

test('API usage: an Anthropic report awaiting data cannot display zero spend', async () => {
    const unavailable = setup('anthropic-api', [
        reply({data: [], has_more: false, next_page: null, data_refreshed_at: null}),
        reply({data: [{group: {type: 'model_group', display_name: 'Claude Sonnet'},
            limits: [{type: 'requests_per_minute', value: 100}]}], has_more: false}),
        reply({}, 403),
    ]);
    assertEqual(await unavailable.provider.fetch(), {metrics: [], quotaAvailability: 'awaiting_data',
        configuredLimits: [{name: 'Claude Sonnet', unit: 'rpm', value: 100}]});
    const empty = setup('anthropic-api', [reply({data: [], has_more: false, next_page: null, data_refreshed_at: '2026-10-08T09:00:00Z'})]);
    assertEqual((await empty.provider.fetch()).metrics[0].amount, 0);
});

test('API usage: duplicate cursors, oversized cursors and excessive pages fail explicitly', async () => {
    for (const responses of [[reply(cost(1, 'usd', true, 'same')), reply(cost(1, 'usd', true, 'same'))], [reply(cost(1, 'usd', true, 'a'.repeat(513)))], Array.from({length: 10}, (_, i) => reply(cost(1, 'usd', true, `p${i}`)))]) {
        const t = setup('openai-api', responses);
        assertEqual((await failure(t.provider.fetch())).code, 'provider_changed');
        assertTrue(t.sent.length <= 10);
    }
});

test('API usage: a saved inference key is distinguished from a missing key', async () => {
    for (const id of ['openai-api', 'anthropic-api']) {
        const denied = setup(id, [reply({error: {message: KEY}}, 403)]);
        const error = await failure(denied.provider.fetch());
        assertEqual([error.code, error.reason], ['auth_required', 'reporting_permission']);
        assertTrue(!error.message.includes(KEY));
        const unconfigured = setup(id, [], {getKey: async () => null});
        assertEqual((await failure(unconfigured.provider.fetch())).reason, 'no_key');
    }
    const insufficient = setup('openai-api', [reply({error: {code: 'insufficient_permissions'}}, 401)]);
    assertEqual((await failure(insufficient.provider.fetch())).reason, 'reporting_permission');
    const workspace = setup('anthropic-api', [reply({error: {type: 'authentication_error',
        message: 'The Admin API requires an Admin API key or an organization-scoped API key.'}}, 401)]);
    assertEqual((await failure(workspace.provider.fetch())).reason, 'reporting_permission');
});

test('API usage: cancellation fences key lookup, request completion and disposal', async () => {
    let cancelled = true, lookups = 0;
    const context = {isCancelled: () => cancelled};
    let t = setup('anthropic-api', [], {getKey: async () => { lookups++; return KEY; }});
    assertEqual((await failure(t.provider.fetch(context))).code, 'network');
    assertEqual([lookups, t.sent.length], [0, 0]);
    cancelled = false;
    t = setup('anthropic-api', [], {getKey: async () => { cancelled = true; return KEY; }});
    assertEqual((await failure(t.provider.fetch(context))).code, 'network');
    assertEqual(t.sent.length, 0);
    cancelled = false;
    t = setup('anthropic-api', [() => { cancelled = true; return reply(anthropic('0')); }]);
    assertEqual((await failure(t.provider.fetch(context))).code, 'network');
    t.provider.dispose();
    assertEqual(t.disposed(), 1);
    cancelled = false;
    assertEqual((await failure(t.provider.fetch(context))).code, 'network');
});

test('API usage: status and transport errors keep secrets out and honor retry hints', async () => {
    for (const [response, code, reason] of [[reply({secret: KEY}, 401), 'auth_required', 'rejected'], [reply({}, 429, '4'), 'rate_limited', undefined], [new Error(KEY), 'network', undefined]]) {
        const t = setup('openai-api', [response]);
        const error = await failure(t.provider.fetch());
        assertEqual(error.code, code);
        assertEqual(error.reason, reason);
        assertTrue(!error.message.includes(KEY));
        if (code === 'rate_limited') assertEqual(error.retryAfterMs, 4000);
    }
    for (const key of [null, 'bad\nkey-value', 'short', 'x'.repeat(513)]) {
        const t = setup('openai-api', [], {getKey: async () => key});
        assertEqual((await failure(t.provider.fetch())).code, 'auth_required');
        assertEqual(t.sent.length, 0);
    }
});

test('API usage: failed page returns no partial sum and next poll restarts the month', async () => {
    const t = setup('anthropic-api', [reply({...anthropic('100'), has_more: true, next_page: 'two'}), reply({}, 429, '3'), reply(anthropic('250'))]);
    assertEqual((await failure(t.provider.fetch())).retryAfterMs, 3000);
    assertEqual((await t.provider.fetch()).metrics[0].amount, 2.5);
    assertTrue(!t.sent[2].url.includes('&page='));
});

test('API usage: cancellation between cost pages dispatches no next page', async () => {
    let calls = 0;
    const t = setup('anthropic-api', [reply({...anthropic('100'), has_more: true, next_page: 'two'})]);
    // The fourth check follows the first response; the fifth is before page two dispatch.
    const context = {isCancelled: () => ++calls >= 5};
    assertEqual((await failure(t.provider.fetch(context))).code, 'network');
    assertEqual(t.sent.length, 1);
});

test('API usage: keyring failures are resumable and never disclose lookup details', async () => {
    const t = setup('openai-api', [], {getKey: async () => { throw new Error(KEY); }});
    const error = await failure(t.provider.fetch());
    assertEqual([error.code, error.reason], ['network', 'keyring']);
    assertTrue(!error.message.includes(KEY));
    assertEqual(t.sent.length, 0);
});

test('OAuth usage: harness-owned credentials are not invalidated or retried after 401', async () => {
    let requests = 0, reads = 0, invalidations = 0;
    const provider = createOAuthUsageProvider({id: 'codex', name: 'Codex', url: 'https://chatgpt.com/usage',
        parse: () => ({metrics: []}), renewOnUnauthorized: () => false,
        http: {request: async () => { requests++; return {status: 401, json: {}}; }},
        tokens: {accessToken: async () => { reads++; return 'synthetic-token'; }, invalidate: () => { invalidations++; }}});
    let failure;
    try { await provider.fetch({isCancelled: () => false}); } catch (error) { failure = error; }
    assertEqual([failure?.code, failure?.reason, requests, reads, invalidations], ['auth_required', 'expired', 1, 1, 0]);
});

test('API usage: empty effective month waits without sending a request', async () => {
    for (const [id, time] of [['openai-api', '2026-12-01T00:00:00.500Z'], ['anthropic-api', '2026-12-01T00:59:59Z']]) {
        const t = setup(id, [], {now: () => Date.parse(time)});
        const result = await t.provider.fetch();
        assertEqual(result.metrics, []);
        assertEqual(result.quotaAvailability, 'awaiting_data');
        assertTrue(t.sent.every(request => !request.url.includes('/analytics/cost')));
        assertEqual(t.sent.length, id === 'anthropic-api' ? 2 : 0);
    }
});

test('API usage: Anthropic keeps report freshness and publishes configured limits separately', async () => {
    const {normalizeSnapshot} = await import('../lib/core/contract.js');
    const t = setup('anthropic-api', [
        reply({...anthropic('123.4'), data_refreshed_at: '2026-10-08T08:00:00Z'}),
        reply({data: [{group: {id: 'rlg_example', type: 'model_group', display_name: 'Claude Sonnet'},
            limits: [{type: 'requests_per_minute', value: 100}, {type: 'tokens_per_day', value: 600000},
                {type: 'fast_itpmca', value: 1000}, {type: 'fast_otpm', value: 200}]}], has_more: false, next_page: null}),
        reply({data: [{scope: {type: 'usage_tier'}, is_enabled: true, period: 'monthly', currency: 'USD', amount: '25000'}],
            has_more: false, next_page: null}),
    ]);
    const result = await t.provider.fetch();
    assertEqual(result.dataRefreshedAt, Date.parse('2026-10-08T08:00:00Z'));
    assertEqual(result.metrics[0].amount, 1.234);
    const {snapshot} = normalizeSnapshot({id: 'anthropic-api', ...result});
    assertEqual(snapshot.configuredLimits.map(({name, unit, value}) => [name, unit, value]),
        [['Usage tier', 'usd_month', 250], ['Claude Sonnet', 'rpm', 100], ['Claude Sonnet', 'tpd', 600000],
            ['Claude Sonnet', 'fast_uncached_itpm', 1000], ['Claude Sonnet', 'fast_otpm', 200]]);
});

test('API usage: Anthropic keeps the monthly cap when the snapshot truncates model rates', async () => {
    const {normalizeSnapshot} = await import('../lib/core/contract.js');
    const data = Array.from({length: 128}, (_, index) => ({
        group: {type: 'model_group', display_name: 'Claude group ' + index},
        limits: [{type: 'requests_per_minute', value: 100}],
    }));
    const t = setup('anthropic-api', [
        reply(anthropic('0')),
        reply({data, has_more: false}),
        reply({data: [{scope: {type: 'usage_tier'}, is_enabled: true, period: 'monthly', currency: 'USD', amount: '25000'}],
            has_more: false}),
    ]);
    const {snapshot} = normalizeSnapshot({id: 'anthropic-api', ...await t.provider.fetch()});
    assertTrue(snapshot.limitsTruncated);
    assertEqual(snapshot.configuredLimits.find(row => row.unit === 'usd_month')?.value, 250);
});

test('API usage: OpenAI project limits paginate and partial failures preserve costs', async () => {
    const first = reply({data: [{id: 'rl_1', model: 'model-a', max_requests_per_1_minute: 50, max_tokens_per_1_minute: 900}],
        has_more: true, last_id: 'rl_1'});
    const t = setup('openai-api', [reply(cost(4)), reply(null, 404), first,
        reply({data: [{id: 'rl_2', model: 'model-b', max_requests_per_1_day: 100}], has_more: false})],
    {projectId: 'proj_test'});
    const result = await t.provider.fetch();
    assertEqual(result.metrics[0].amount, 4);
    assertEqual(result.configuredLimits.map(({name, unit, value}) => [name, unit, value]),
        [['model-a', 'rpm', 50], ['model-a', 'tpm', 900], ['model-b', 'rpd', 100]]);
    assertTrue(t.sent[3].url.includes('/projects/proj_test/rate_limits?after=rl_1'));
    const partial = setup('openai-api', [reply(cost(4)), reply(null, 404), first, reply({}, 403)],
        {projectId: 'proj_test'});
    const rejected = await partial.provider.fetch();
    assertEqual(rejected.metrics[0].amount, 4);
    assertEqual(rejected.limitsStatus, 'permission');
    assertTrue(!rejected.configuredLimits);
});

test('API usage: optional limits yield their request budget to successfully fetched costs', async () => {
    const t = setup('anthropic-api', [reply(anthropic('500'))]);
    const result = await t.provider.fetch({isCancelled: () => false, remainingMs: () => 400});
    assertEqual(result.metrics[0].amount, 5);
    assertEqual(result.limitsStatus, 'unavailable');
    assertEqual(t.sent.length, 1);
});

test('API usage: rate-limit retry hints pause optional calls without suppressing costs', async () => {
    let timestamp = NOW;
    const t = setup('openai-api', [
        reply(cost(3)), reply(null, 404), reply({}, 429, '600'),
        reply(cost(4)), reply(null, 404),
        reply(cost(5)), reply(null, 404),
        reply({data: [{model: 'model-a', max_requests_per_1_minute: 5}], has_more: false}),
    ], {projectId: 'proj_test', now: () => timestamp});
    assertEqual((await t.provider.fetch()).limitsStatus, 'rate_limited');
    timestamp += 300_000;
    const held = await t.provider.fetch();
    assertEqual([held.metrics[0].amount, held.limitsStatus, t.sent.length], [4, 'rate_limited', 5]);
    timestamp += 300_000;
    assertEqual((await t.provider.fetch()).configuredLimits.map(row => row.value), [5]);
});
