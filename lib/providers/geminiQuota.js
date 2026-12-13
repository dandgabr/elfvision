// Read-only Google Cloud integration for the Gemini Developer API.
import {changed} from '../core/apiUsage.js';
import {errorForStatus, ProviderError} from '../core/errors.js';
import {GEMINI_PROJECT_NUMBER} from '../core/geminiQuota.js';
import {TokenError} from '../oauth/tokenManager.js';
import {tokenFailure} from './oauthUsage.js';

const SERVICE = 'generativelanguage.googleapis.com';
const GEMINI_PROJECT_ID = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
const MINUTE = 60_000;
const LOOKBACK = 10 * MINUTE;
const FRESHNESS = 5 * MINUTE;
const QUOTAS = /^generate_content_(free_tier|paid_tier_[123])_(requests|input_token_count)$/;
const RESOURCE = SERVICE + '/Location';

function quotaDefinition(metric) {
    // Google still publishes the Tier 1 input-token quota under its original ID.
    if (metric === 'generate_content_paid_tier_input_token_count')
        return {tier: 'paid_tier_1', kind: 'input_token_count'};
    const match = QUOTAS.exec(metric);
    return match ? {tier: match[1], kind: match[2]} : null;
}

async function pages(ask, url, field) {
    const rows = [];
    const seen = new Set();
    let suffix = '';
    for (let page = 0; page < 10; page++) {
        const body = await ask(url + suffix);
        if (!body || typeof body !== 'object' || (body[field] !== undefined && !Array.isArray(body[field])))
            throw changed();
        // Google omits empty repeated fields. Partial Monitoring replies are unsafe to combine.
        if (body.unreachable?.length || body.executionErrors?.length)
            throw new ProviderError('network', 'incomplete Google Cloud data');
        for (const row of body[field] ?? []) rows.push(row);
        const next = body.nextPageToken;
        if (next == null || next === '') return rows;
        if (typeof next !== 'string' || next.length > 4096 || seen.has(next)) throw changed();
        seen.add(next);
        suffix = '&pageToken=' + encodeURIComponent(next);
    }
    throw changed();
}

function quotaLimits(metrics) {
    const found = new Map();
    for (const row of metrics) {
        const metric = typeof row?.metric === 'string' && row.metric.startsWith(SERVICE + '/') &&
            row.metric.slice(SERVICE.length + 1);
        if (!metric || !quotaDefinition(metric) || !Array.isArray(row.consumerQuotaLimits)) continue;
        const limits = row.consumerQuotaLimits.filter(limit =>
            typeof limit?.unit === 'string' && Array.isArray(limit.quotaBuckets));
        if (limits.length) found.set(metric, limits);
    }
    return found;
}

function counter(raw) {
    if (typeof raw !== 'string' || !/^\d+$/.test(raw)) return null;
    const value = Number(raw);
    return Number.isSafeInteger(value) ? value : null;
}

function configuredRows(candidates) {
    const scopes = new Map();
    for (const [metric, limits] of candidates) {
        const {tier, kind} = quotaDefinition(metric);
        const nameFor = model => [model, tier.replaceAll('_', ' ')].filter(Boolean).join(' · ');
        for (const limit of limits) {
            const period = /^1\/(min|d)(?:\/|$)/.exec(limit.unit)?.[1];
            const unit = kind === 'requests' ? (period === 'min' ? 'rpm' : period === 'd' ? 'rpd' : null)
                : period === 'min' ? 'itpm' : null;
            if (!unit) continue;
            for (const bucket of limit.quotaBuckets) {
                const dimensions = bucket?.dimensions ?? {};
                const value = counter(bucket?.effectiveLimit);
                if (value === null || Object.keys(dimensions).some(key => !['model', 'location'].includes(key))) continue;
                const name = [nameFor(dimensions.model), dimensions.location].filter(Boolean).join(' · ');
                const model = dimensions.model ?? '';
                const location = dimensions.location ?? '';
                const key = JSON.stringify([tier, location]);
                const models = scopes.get(key) ?? new Map();
                const limitsByModel = models.get(model) ?? [];
                limitsByModel.push({name, unit, value, model, tier: tier.replaceAll('_', ' '), location});
                models.set(model, limitsByModel);
                scopes.set(key, models);
            }
        }
    }
    // The cache caps rows. Alternate scopes before that cap can discard a whole tier.
    const groups = [...scopes.values()].map(models => [...models.values()]);
    const rows = [];
    const longest = groups.reduce((max, models) => Math.max(max, models.length), 0);
    for (let index = 0; index < longest; index++) {
        for (const models of groups) {
            for (const limit of models[index] ?? [])
                rows.push(limit);
        }
    }
    return rows;
}

function configuredLimit(buckets, labels) {
    let specificity = -1;
    let result = null;
    for (const bucket of buckets ?? []) {
        const dimensions = Object.entries(bucket?.dimensions ?? {});
        if (dimensions.length < specificity || dimensions.some(([key, value]) => labels[key] !== value)) continue;
        const value = counter(bucket?.effectiveLimit);
        result = dimensions.length === specificity && result !== value ? null : value;
        specificity = dimensions.length;
    }
    return result;
}

function observations(series, type, kind, projectContainers, now) {
    const usage = kind === 'DELTA';
    return series.flatMap(row => {
        const labels = row?.metric?.labels;
        const resource = row?.resource?.labels;
        if (row?.metric?.type !== type || row.metricKind !== kind || row.valueType !== 'INT64' ||
            row.resource?.type !== RESOURCE || !projectContainers.has(resource?.resource_container) ||
            typeof resource.location !== 'string' || typeof labels?.model !== 'string' ||
            typeof labels.limit_name !== 'string' || !Array.isArray(row.points) ||
            Object.keys(labels).some(key => !['limit_name', 'model', ...(usage ? ['method'] : [])].includes(key)))
            return [];
        return row.points.flatMap(point => {
            const end = Date.parse(point?.interval?.endTime);
            const start = Date.parse(point?.interval?.startTime);
            const value = counter(point?.value?.int64Value);
            if (value === null || !Number.isFinite(end) || end > now || now - end > FRESHNESS ||
                (usage && end - start !== MINUTE)) return [];
            return [{end, value, model: labels.model, limit: labels.limit_name, location: resource.location,
                method: labels.method ?? ''}];
        });
    });
}

function comparableSamples(usage, limits, effective) {
    const keyFor = ({model, limit, location, end}) => JSON.stringify([model, limit, location, end]);
    const gauges = new Map();
    for (const row of limits) {
        const key = keyFor(row);
        gauges.set(key, gauges.has(key) ? null : row.value);
    }
    const grouped = new Map();
    for (const row of usage) {
        const key = keyFor(row);
        const group = grouped.get(key) ?? {row, methods: new Map()};
        group.methods.set(row.method, group.methods.has(row.method) ? null : row.value);
        grouped.set(key, group);
    }
    const latest = new Map();
    for (const {row, methods} of grouped.values()) {
        const gauge = gauges.get(keyFor(row));
        if (!gauge || [...methods.values()].includes(null)) continue;
        // Service Usage limit names are opaque. Use the published quota metric,
        // dimensions and observed value, and require an unambiguous minute limit.
        const matching = effective.filter(limit => configuredLimit(limit.quotaBuckets,
            {model: row.model, location: row.location}) === gauge);
        if (matching.length !== 1 || !/^1\/min(?:\/|$)/.test(matching[0].unit)) continue;
        const total = [...methods.values()].reduce((sum, sample) => sum + sample, 0);
        if (!Number.isSafeInteger(total)) continue;
        const key = JSON.stringify([row.model, row.limit, row.location]);
        if ((latest.get(key)?.row.end ?? -Infinity) < row.end)
            latest.set(key, {row, percentUsed: Math.min(100, 100 * total / gauge)});
    }
    return [...latest.values()];
}

export function createGeminiQuotaProvider({projectNumber, http, tokens, now = Date.now, renewOnUnauthorized = () => true}) {
    let disposed = false;
    let renewAfter = 0;
    return {id: 'gemini-api', name: 'Google AI Studio', intervalMs: 5 * MINUTE,
        dispose() { disposed = true; http.dispose?.(); },
        async fetch(context) {
            const check = () => {
                if (disposed || context?.isCancelled()) throw new ProviderError('network', 'the request was cancelled');
            };
            check();
            if (typeof projectNumber !== 'string' || !GEMINI_PROJECT_NUMBER.test(projectNumber))
                return {metrics: [], quotaAvailability: 'unsupported', limitsStatus: 'project_required', limitsProjectId: ''};

            const accessToken = async () => {
                try { return await tokens.accessToken(); }
                catch (error) {
                    check();
                    throw error instanceof TokenError ? tokenFailure(error) : new ProviderError('network', 'cannot get a token');
                }
            };
            const reading = {metrics: [], quotaAvailability: 'available', limitsProjectId: projectNumber};
            let token = await accessToken();
            let renewal;
            const request = url => {
                check();
                return http.request(url, {
                    method: 'GET', headers: {Authorization: `Bearer ${token}`}, maxBytes: 1024 * 1024, context,
                    timeoutMs: Math.min(8000, (context?.remainingMs?.() ?? Infinity) - 500),
                });
            };
            const ask = async url => {
                let reply = await request(url);
                check();
                if (reply.status === 401 && tokens.invalidate && renewOnUnauthorized() && (renewal || now() >= renewAfter)) {
                    if (!renewal) {
                        renewAfter = now() + 30 * MINUTE;
                        tokens.invalidate();
                        renewal = accessToken();
                    }
                    token = await renewal;
                    reply = await request(url);
                    check();
                }
                if (reply.status === 401)
                    throw new ProviderError('auth_required', 'Google sign-in expired', {reason: 'expired'});
                const error = errorForStatus(reply.status, reply.retryAfter);
                if (error) throw error;
                return reply.json;
            };
            const statusFor = error => error?.code === 'auth_required' ? 'permission' :
                error?.code === 'rate_limited' ? 'rate_limited' : 'unavailable';
            const timestamp = now();
            const config = `https://serviceusage.googleapis.com/v1beta1/projects/${projectNumber}/services/${SERVICE}/consumerQuotaMetrics?view=FULL`;
            let candidates, projectId;
            try {
                const project = await ask(`https://cloudresourcemanager.googleapis.com/v3/projects/${projectNumber}`);
                if (project?.name !== `projects/${projectNumber}` ||
                    typeof project.projectId !== 'string' || !GEMINI_PROJECT_ID.test(project.projectId))
                    throw changed();
                projectId = project.projectId;
                candidates = quotaLimits(await pages(ask, config, 'metrics'));
            }
            catch (error) {
                check();
                if (error?.reason === 'expired' || error?.code === 'rate_limited') throw error;
                return {...reading, limitsStatus: statusFor(error)};
            }

            const samples = [];
            let limitsStatus;
            const configuredLimits = configuredRows(candidates);
            const projectContainers = new Set([projectId, projectNumber, `projects/${projectId}`, `projects/${projectNumber}`]);
            for (const [metric, effective] of candidates) {
                if (!effective.some(limit => /^1\/min(?:\/|$)/.test(limit.unit))) continue;
                if ((context?.remainingMs?.() ?? Infinity) <= 1000) break;
                const read = async (suffix, kind) => {
                    const type = `${SERVICE}/quota/${metric}/${suffix}`;
                    const query = [
                        ['filter', `project = "${projectId}" AND metric.type = "${type}" AND resource.type = "${RESOURCE}"`],
                        ['view', 'FULL'],
                        ['pageSize', '2500'],
                        ['interval.startTime', new Date(timestamp - LOOKBACK).toISOString()],
                        ['interval.endTime', new Date(timestamp).toISOString()],
                    ].map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&');
                    const url = `https://monitoring.googleapis.com/v3/projects/${projectNumber}/timeSeries?${query}`;
                    return observations(await pages(ask, url, 'timeSeries'), type, kind, projectContainers, timestamp);
                };
                try {
                    const [usage, limits] = await Promise.all([read('usage', 'DELTA'), read('limit', 'GAUGE')]);
                    for (const sample of comparableSamples(usage, limits, effective))
                        samples.push({...sample, metric});
                    samples.sort((a, b) => b.percentUsed - a.percentUsed || b.row.end - a.row.end ||
                        a.metric.localeCompare(b.metric) || a.row.model.localeCompare(b.row.model) ||
                        a.row.location.localeCompare(b.row.location) || a.row.limit.localeCompare(b.row.limit));
                    if (samples.length > 16) samples.length = 16;
                } catch (error) {
                    check();
                    if (error?.reason === 'expired') throw error;
                    limitsStatus ??= statusFor(error);
                    if (error?.code === 'rate_limited') break;
                }
            }
            check();
            if (configuredLimits.length)
                reading.configuredLimits = configuredLimits;
            if (!samples.length)
                return {...reading, limitsStatus: limitsStatus ?? 'no_matching_data'};
            return {
                ...reading,
                dataRefreshedAt: Math.min(...samples.map(({row}) => row.end)),
                ...(limitsStatus ? {limitsStatus} : {}),
                metrics: samples.map(({row, percentUsed, metric}, index) => {
                    const {tier, kind} = quotaDefinition(metric);
                    const unit = kind === 'requests' ? 'RPM' : 'TPM';
                    const tierLabel = tier === 'free_tier' ? 'Free tier' : `Tier ${tier.slice(-1)}`;
                    const name = `${tierLabel} · ${unit} · ${row.model} · ${row.location}`;
                    return {id: `gemini-minute-${index}`, kind: 'percent', window: 'none', percentUsed,
                        pool: {id: `gemini-minute-${index}`, name, short: unit}};
                }),
            };
        }};
}
