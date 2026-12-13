// Synthetic snapshots follow the same contract as live provider reports.
// API templates are opt-in; the initial demo keeps its original four connectors.

const MINUTE = 60 * 1000;
const SESSION_SECS = 5 * 3600;
const WEEK_SECS = 7 * 24 * 3600;
const MONTH_SECS = 30 * 24 * 3600;

function percentMetric(id, window, windowSecs, percentUsed, minutesToReset, nowMs, pool) {
    return {
        id,
        kind: 'percent',
        window,
        windowSecs,
        resetsAt: nowMs + minutesToReset * MINUTE,
        percentUsed,
        ...(pool ? {pool} : {}),
    };
}

/**
 * The "my day" scenario from the design mockups.
 *
 * @param {number} [nowMs] - clock reference, milliseconds since the epoch
 * @returns {object[]} snapshots in the fixed provider order
 */
export function demoSnapshots(nowMs = Date.now(), {includeApi = false} = {}) {
    const source = {kind: 'fresh', fetchedAt: nowMs - 2 * MINUTE};
    const snapshots = [
        {
            id: 'command-code', name: 'Command Code', plan: 'Pro', state: 'ok', source,
            metrics: [
                percentMetric('session', 'session', SESSION_SECS, 42, 133, nowMs),
                percentMetric('week', 'week', WEEK_SECS, 18, 6120, nowMs),
                percentMetric('month', 'month', MONTH_SECS, 55, 20000, nowMs),
            ],
        },
        {
            id: 'codex', name: 'Codex', plan: 'Plus', state: 'ok', source,
            metrics: [
                percentMetric('session', 'session', SESSION_SECS, 82, 47, nowMs),
                percentMetric('week', 'week', WEEK_SECS, 40, 6120, nowMs),
            ],
        },
        {
            id: 'claude', name: 'Claude', plan: 'Max', state: 'ok', source,
            metrics: [
                percentMetric('session', 'session', SESSION_SECS, 61, 190, nowMs),
                percentMetric('week', 'week', WEEK_SECS, 97, 3000, nowMs),
            ],
        },
        {
            id: 'antigravity', name: 'Antigravity', plan: 'Pro', state: 'ok', source,
            metrics: [
                percentMetric('gemini-session', 'session', SESSION_SECS, 35, 150, nowMs,
                    {id: 'gemini', name: 'Gemini', short: 'G'}),
                percentMetric('gemini-week', 'week', WEEK_SECS, 20, 5000, nowMs,
                    {id: 'gemini', name: 'Gemini', short: 'G'}),
                percentMetric('3p-session', 'session', SESSION_SECS, 58, 95, nowMs,
                    {id: '3p', name: 'Claude and GPT', short: 'C/G'}),
                percentMetric('3p-week', 'week', WEEK_SECS, 74, 3000, nowMs,
                    {id: '3p', name: 'Claude and GPT', short: 'C/G'}),
            ],
        },
    ];
    if (!includeApi)
        return snapshots;
    const date = new Date(nowMs);
    const monthEnd = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
    return [...snapshots,
        {id: 'openai-api', name: 'OpenAI API', plan: 'Organization', state: 'ok', source,
            configuredLimits: [{name: 'Example model', unit: 'rpm', value: 500}, {name: 'Example model', unit: 'tpm', value: 200000}],
            metrics: [{id: 'api-spend', kind: 'spend', amount: 24.8, limit: 100, currency: 'USD', window: 'month', resetsAt: monthEnd}]},
        {id: 'anthropic-api', name: 'Anthropic API', plan: 'Organization', state: 'ok', source,
            dataRefreshedAt: nowMs - 240 * MINUTE,
            configuredLimits: [{name: 'Example model group', unit: 'rpm', value: 100}, {name: 'Usage tier', unit: 'usd_month', value: 250}],
            metrics: [{id: 'api-spend', kind: 'spend', amount: 37.6, currency: 'USD', window: 'month', resetsAt: monthEnd}]},
        {id: 'gemini-api', name: 'Google AI Studio', plan: '', state: 'ok', source,
            dataRefreshedAt: nowMs - 2 * MINUTE,
            configuredLimits: [{name: 'Example Gemini model', unit: 'rpm', value: 100}],
            metrics: [{id: 'example-rpm', kind: 'percent', window: 'none', percentUsed: 28,
                pool: {id: 'example-gemini', name: 'Example Gemini model · RPM', short: 'RPM'}}]},
    ];
}
