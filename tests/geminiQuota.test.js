import {test, assertEqual, assertTrue} from './harness.js';
import {createGeminiQuotaProvider} from '../lib/providers/geminiQuota.js';

const now = Date.parse('2026-12-12T12:05:00Z');
const metric = 'generativelanguage.googleapis.com/generate_content_free_tier_requests';
const limitName = 'GenerateRequestsPerMinutePerProjectPerModel-FreeTier';
const endTime = '2026-12-12T12:02:00Z';
function series(kind, value, overrides = {}) {
    return {
        metric: {type: metric.replace('/', '/quota/') + '/' + kind, labels: {limit_name: limitName, model: 'gemini-example',
            ...(kind === 'usage' ? {method: 'GenerateContent'} : {})}},
        resource: {type: 'generativelanguage.googleapis.com/Location', labels: {resource_container: 'projects/123456', location: 'global'}},
        metricKind: kind === 'usage' ? 'DELTA' : 'GAUGE', valueType: 'INT64',
        points: [{interval: {endTime, ...(kind === 'usage' ? {startTime: '2026-12-12T12:01:00Z'} : {})},
            value: {int64Value: String(value)}}],
        ...overrides,
    };
}

function setup({usage = series('usage', 20), limit = series('limit', 100), status = 200, daily = false, quotaMetrics} = {}) {
    const requests = [];
    const http = {async request(url, options) {
        requests.push([url, options]);
        if (url === 'https://cloudresourcemanager.googleapis.com/v3/projects/123456')
            return {status: 200, json: {name: 'projects/123456', projectId: 'gemini-test-project'}};
        if (url.startsWith('https://serviceusage.googleapis.com/'))
            return {status, json: {metrics: quotaMetrics ?? [{metric, consumerQuotaLimits: [
                {name: 'projects/123456/services/generativelanguage.googleapis.com/consumerQuotaMetrics/example/limits/%2Fmin%2Fproject',
                    unit: '1/min/{project}/{model}', quotaBuckets: [{effectiveLimit: '100', dimensions: {model: 'gemini-example'}}]},
                ...(daily ? [{unit: '1/d/{project}/{model}', quotaBuckets: [{effectiveLimit: '100', dimensions: {model: 'gemini-example'}}]}] : []),
            ]}]}};
        const isUsage = decodeURIComponent(url).includes('/usage');
        const rows = isUsage ? usage : limit;
        return {status: 200, json: {timeSeries: Array.isArray(rows) ? rows : [rows]}};
    }};
    return {requests, provider: createGeminiQuotaProvider({projectNumber: '123456',
        now: () => now, http, tokens: {accessToken: async () => 'fixture-token'}})};
}

test('Gemini quota: reads a matching minute from Service Usage and Monitoring', async () => {
    const {provider, requests} = setup();
    const result = await provider.fetch();
    assertEqual(result.metrics.map(row => row.percentUsed), [20]);
    assertEqual(result.dataRefreshedAt, Date.parse(endTime));
    assertEqual(requests.length, 4);
    assertTrue(requests.slice(2).every(([url]) => url.startsWith('https://monitoring.googleapis.com/v3/projects/123456/')));
    assertTrue(requests.slice(2).every(([url]) => decodeURIComponent(url).includes('project = "gemini-test-project"')));
    assertTrue(requests.every(([url, options]) => !url.includes('fixture-token') &&
        options.method === 'GET' && options.headers.Authorization === 'Bearer fixture-token'));
});

test('Gemini quota: keeps the highest comparable usage when more than 16 models report', async () => {
    const models = Array.from({length: 17}, (_, index) => 'gemini-model-' + index);
    const sample = (kind, value, model) => {
        const row = series(kind, value);
        row.metric.labels.model = model;
        return row;
    };
    const {provider} = setup({
        usage: models.map((model, index) => sample('usage', index === 16 ? 99 : index, model)),
        limit: models.map(model => sample('limit', 100, model)),
        quotaMetrics: [{metric, consumerQuotaLimits: [{unit: '1/min/{project}/{model}',
            quotaBuckets: models.map(model => ({effectiveLimit: '100', dimensions: {model}}))}]}],
    });
    const {metrics} = await provider.fetch();
    assertEqual(metrics.length, 16);
    assertEqual(metrics[0].percentUsed, 99);
    assertTrue(metrics[0].pool.name.includes(models[16]));
});

test('Gemini quota: project mismatch, stale points and mismatched limits never produce percentages', async () => {
    const otherProject = series('usage', 20, {resource: {type: 'generativelanguage.googleapis.com/Location', labels: {resource_container: 'projects/987654', location: 'global'}}});
    const old = series('usage', 20);
    old.points[0].interval = {startTime: '2026-12-12T11:49:00Z', endTime: '2026-12-12T11:50:00Z'};
    for (const options of [{usage: otherProject}, {usage: old}, {limit: series('limit', 200)}, {daily: true}])
        assertEqual((await setup(options).provider.fetch()).metrics, []);
    const denied = await setup({status: 403}).provider.fetch();
    assertEqual(denied.limitsStatus, 'permission');
    assertEqual(denied.metrics, []);
    const configured = await setup({usage: old, daily: true}).provider.fetch();
    assertEqual(configured.configuredLimits.map(({unit, value}) => [unit, value]), [['rpm', 100], ['rpd', 100]]);
});

test('Gemini quota: the cache row cap preserves different quota tiers', async () => {
    const {normalizeSnapshot} = await import('../lib/core/contract.js');
    const largeTier = Array.from({length: 140}, (_, index) => ({
        effectiveLimit: '100', dimensions: {model: 'gemini-test-' + index},
    }));
    const budget = quotaBuckets => [{unit: '1/min/{project}/{model}', quotaBuckets}];
    const {provider} = setup({quotaMetrics: [
        {metric, consumerQuotaLimits: budget(largeTier)},
        {metric: 'generativelanguage.googleapis.com/generate_content_paid_tier_1_requests',
            consumerQuotaLimits: budget([{effectiveLimit: '200', dimensions: {model: 'gemini-test-0'}}])},
    ]});
    const reading = await provider.fetch();
    const {snapshot} = normalizeSnapshot({id: 'gemini-api', ...reading});
    assertEqual(snapshot.configuredLimits.length, 128);
    assertTrue(snapshot.limitsTruncated);
    assertEqual(snapshot.configuredLimits.find(row => row.tier === 'paid tier 1')?.value, 200);
});

test('Gemini quota: reports the legacy paid input-token metric under Tier 1', async () => {
    const inputMetric = 'generativelanguage.googleapis.com/generate_content_paid_tier_input_token_count';
    const inputSeries = (kind, value) => {
        const row = series(kind, value);
        row.metric.type = inputMetric.replace('/', '/quota/') + '/' + kind;
        return row;
    };
    const minuteLimit = {unit: '1/min/{project}/{model}',
        quotaBuckets: [{effectiveLimit: '1000000', dimensions: {model: 'gemini-example'}}]};
    const {provider, requests} = setup({usage: inputSeries('usage', 200000), limit: inputSeries('limit', 1000000), quotaMetrics: [
        {metric: inputMetric, consumerQuotaLimits: [minuteLimit]},
        {metric: 'generativelanguage.googleapis.com/generate_content_requests', consumerQuotaLimits: [
            {unit: '1/min/{project}', quotaBuckets: [{effectiveLimit: '100'}]},
        ]},
    ]});
    const reading = await provider.fetch();
    assertEqual(reading.configuredLimits.map(({tier, unit, value}) => [tier, unit, value]),
        [['paid tier 1', 'itpm', 1000000]]);
    assertEqual(reading.metrics.map(row => [row.pool.name, row.percentUsed]),
        [['Tier 1 · TPM · gemini-example · global', 20]]);
    assertEqual(requests.length, 4);
    assertTrue(requests.slice(2).every(([url]) =>
        decodeURIComponent(url).includes('/quota/generate_content_paid_tier_input_token_count/')));
});

test('Gemini quota: registered OAuth connector polls with its own Google Cloud project', async () => {
    const {createProvider} = await import('../lib/providers/index.js');
    const {providerMeta} = await import('../lib/core/providerRegistry.js');
    const {encodeSecret} = await import('../lib/oauth/secret.js');
    const requests = [];
    const meta = providerMeta('gemini-api');
    assertTrue(meta?.available && meta.auth === 'oauth-pkce');
    const gate = {capture: async () => ({}), assertCurrent: async () => {}, registerCanceller: () => () => {}};
    const provider = createProvider('gemini-api', {gate, projectId: '123456', deps: {
        configCache: {get: async () => null},
        lookupSecret: async () => encodeSecret({access: 'fixture-token', expiresAt: Date.now() + 600_000, refresh: 'fixture-refresh', gen: 'fixture'}),
        createHttp: () => ({async request(url, options) {
            requests.push([url, options.headers.Authorization]);
            return {status: 403, json: {}};
        }}),
    }});
    try {
        const reading = await provider.fetch();
        assertEqual(reading.limitsStatus, 'permission');
        assertEqual(requests, [['https://cloudresourcemanager.googleapis.com/v3/projects/123456', 'Bearer fixture-token']]);
    } finally { await provider.dispose(); }
});
