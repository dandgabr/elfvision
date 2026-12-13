// Fixed, read-only endpoints for organization costs.
import {KEY_PATTERN} from '../core/commandCode.js';
import {credentialLookupError, ProviderError, errorForStatus} from '../core/errors.js';
import {changed, monthBounds, OPENAI_PROJECT_PATTERN, parseCostPage, parseSpendLimit, spendMetric} from '../core/apiUsage.js';

const HOSTS = {'openai-api': 'api.openai.com', 'anthropic-api': 'api.anthropic.com'};
const MAX_PAGES = 10;
const HOUR = 60 * 60 * 1000;
const OPENAI_UNITS = {max_requests_per_1_minute: 'rpm', max_tokens_per_1_minute: 'tpm', max_requests_per_1_day: 'rpd'};
const ANTHROPIC_UNITS = new Map([
    ['requests_per_minute', 'rpm'], ['input_tokens_per_minute', 'itpm'],
    ['input_tokens_per_minute_cache_aware', 'uncached_itpm'], ['output_tokens_per_minute', 'otpm'],
    ['tokens_per_minute', 'tpm'], ['tokens_per_day', 'tpd'],
    ['fast_itpmca', 'fast_uncached_itpm'], ['fast_otpm', 'fast_otpm'],
]);

async function listPages(ask, path, cursorKey, nextKey, parse) {
    const seen = new Set();
    const rows = [];
    let suffix = '';
    for (let page = 0; page < MAX_PAGES; page++) {
        const body = await ask(path + suffix);
        if (!Array.isArray(body?.data) || (body.has_more !== undefined && typeof body.has_more !== 'boolean'))
            throw changed();
        rows.push(...body.data.flatMap(parse));
        const next = body.has_more === false ? null : body[nextKey];
        if (next == null && body.has_more !== true) return rows;
        if (typeof next !== 'string' || !/^[\x21-\x7e]{1,512}$/.test(next) || seen.has(next)) throw changed();
        seen.add(next);
        suffix = `${path.includes('?') ? '&' : '?'}${cursorKey}=${encodeURIComponent(next)}`;
    }
    throw changed();
}

function rateRow(name, unit, value) {
    return unit && typeof name === 'string' && name && Number.isSafeInteger(value) && value >= 0
        ? [{name, unit, value}] : [];
}

function openAiRates(row) {
    if (typeof row?.model !== 'string') throw changed();
    return Object.entries(OPENAI_UNITS).flatMap(([key, unit]) => rateRow(row.model, unit, row[key]));
}

function anthropicRates(row) {
    if (row?.group?.type !== 'model_group') return [];
    if (!Array.isArray(row.limits) || typeof row.group.display_name !== 'string') throw changed();
    return row.limits.flatMap(limit => rateRow(row.group.display_name, ANTHROPIC_UNITS.get(limit?.type), limit?.value));
}

function anthropicCap(row) {
    if (row?.scope?.type !== 'usage_tier' || row.is_enabled !== true || row.period !== 'monthly' ||
        row.currency !== 'USD' || typeof row.amount !== 'string' || !/^\d+$/.test(row.amount)) return [];
    const cents = Number(row.amount);
    return Number.isSafeInteger(cents) ? [{name: 'Usage tier', unit: 'usd_month', value: cents / 100}] : [];
}

function lacksReportingPermission(id, {status, json}) {
    if (status === 403) return true;
    if (status !== 401) return false;
    const error = json?.error;
    return id === 'openai-api' ? error?.code === 'insufficient_permissions'
        : error?.type === 'authentication_error' && typeof error.message === 'string' &&
            error.message.startsWith('The Admin API requires an Admin API key');
}

export function createApiUsageProvider({id, name, http, getKey, now = Date.now, projectId}) {
    if (!Object.hasOwn(HOSTS, id)) throw changed();
    let disposed = false;
    const retryAt = new Map();
    const check = context => {
        if (disposed || context?.isCancelled()) throw new ProviderError('network', 'the request was cancelled');
    };
    return {
        id, name, plan: '', intervalMs: 5 * 60 * 1000,
        dispose() { disposed = true; http.dispose?.(); },
        async fetch(context) {
            check(context);
            let key;
            try { key = await getKey(context); } catch (error) {
                check(context);
                throw credentialLookupError(error?.code);
            }
            check(context);
            if (!key) throw new ProviderError('auth_required', 'no API key is stored', {reason: 'no_key'});
            if (typeof key !== 'string' || !KEY_PATTERN.test(key))
                throw new ProviderError('auth_required', 'the stored key is not valid', {reason: 'rejected'});
            const headers = id === 'anthropic-api' ? {'x-api-key': key, 'anthropic-version': '2026-10-21',
                'anthropic-beta': 'analytics-usage-cost-2026-08-24'} : {Authorization: `Bearer ${key}`};
            const ask = async (path, requestHeaders = headers, timeoutMs) => {
                check(context);
                if (timeoutMs !== undefined && timeoutMs <= 0)
                    throw new ProviderError('network', 'reporting time budget exhausted');
                let reply;
                try {
                    reply = await http.request(`https://${HOSTS[id]}${path}`, {
                        method: 'GET', headers: requestHeaders, context, maxBytes: 1024 * 1024,
                        ...(timeoutMs !== undefined ? {timeoutMs} : {})});
                } catch (error) {
                    if (error instanceof ProviderError) throw error;
                    throw new ProviderError('network', 'cannot reach the reporting server');
                }
                check(context);
                if (lacksReportingPermission(id, reply))
                    throw new ProviderError('auth_required', 'the key cannot read organization costs', {reason: 'reporting_permission'});
                const failure = errorForStatus(reply.status, reply.retryAfter);
                if (failure) throw failure;
                return reply.json;
            };
            const timestamp = now();
            const bounds = monthBounds(timestamp);
            const granularity = id === 'anthropic-api' ? HOUR : 1000;
            const monthStarted = Math.floor(timestamp / granularity) * granularity > bounds.start;
            if (!monthStarted && id === 'openai-api')
                return {metrics: [], quotaAvailability: 'awaiting_data'};
            const base = id === 'openai-api' ?
                `/v1/organization/costs?start_time=${bounds.start / 1000}&end_time=${Math.floor(timestamp / 1000)}&bucket_width=1d&limit=31` :
                `/v1/organizations/analytics/cost?starting_at=${encodeURIComponent(new Date(bounds.start).toISOString())}&ending_at=${encodeURIComponent(new Date(timestamp).toISOString())}`;
            let dataRefreshedAt;
            const metrics = [];
            if (monthStarted) {
                let cursor = null, total = 0;
                const seen = new Set();
                for (let page = 0; page < MAX_PAGES; page++) {
                    const body = await ask(base + (cursor === null ? '' : `&page=${encodeURIComponent(cursor)}`));
                    if (id === 'anthropic-api') {
                        if (body?.data_refreshed_at === null && Array.isArray(body.data) && body.data.length === 0 &&
                            body.has_more === false && cursor === null)
                            break;
                        const refreshed = typeof body?.data_refreshed_at === 'string' ? Date.parse(body.data_refreshed_at) : NaN;
                        if (Number.isFinite(refreshed))
                            dataRefreshedAt = Math.min(dataRefreshedAt ?? refreshed, refreshed);
                    }
                    const parsed = parseCostPage(id, body);
                    total += parsed.amount;
                    if (parsed.next === null) {
                        metrics.push(spendMetric(total, timestamp));
                        break;
                    }
                    if (seen.has(parsed.next) || page === MAX_PAGES - 1) throw changed();
                    seen.add(parsed.next);
                    cursor = parsed.next;
                }
            }
            const optionalUntil = now() + 5000;
            const askOptional = (path, requestHeaders) => ask(path, requestHeaders,
                Math.min(optionalUntil - now(), (context?.remainingMs?.() ?? Infinity) - 500));
            const readOptional = async (resource, fetch) => {
                if ((retryAt.get(resource) ?? 0) > now())
                    return {status: 'rate_limited'};
                try { return {value: await fetch()}; }
                catch (error) {
                    check(context);
                    if (error?.code === 'rate_limited' && Number.isFinite(error.retryAfterMs))
                        retryAt.set(resource, now() + error.retryAfterMs);
                    return {status: error?.code === 'auth_required' ? 'permission' :
                        error?.code === 'rate_limited' ? 'rate_limited' : 'unavailable'};
                }
            };
            let rates, cap;
            if (id === 'openai-api') {
                const [spendLimit, projectRates] = await Promise.all([
                    readOptional('cap', async () => parseSpendLimit(await askOptional('/v1/organization/spend_limit'))),
                    OPENAI_PROJECT_PATTERN.test(projectId ?? '') ? readOptional('rates', () => listPages(askOptional,
                        `/v1/organization/projects/${projectId}/rate_limits`, 'after', 'last_id', openAiRates)) : null,
                ]);
                if (spendLimit.value != null) metrics[0].limit = spendLimit.value;
                rates = projectRates;
            } else {
                const admin = {'x-api-key': key, 'anthropic-version': headers['anthropic-version']};
                [rates, cap] = await Promise.all([
                    readOptional('rates', () => listPages(path => askOptional(path, admin), '/v1/organizations/rate_limits', 'page', 'next_page', anthropicRates)),
                    readOptional('cap', () => listPages(path => askOptional(path, {...admin, 'anthropic-beta': 'spend-limit-reads-2026-09-26'}),
                        '/v1/organizations/spend_limits?scope_type%5B%5D=usage_tier', 'page', 'next_page', anthropicCap)),
                ]);
            }
            check(context);
            // Keep the organization cap when the snapshot bounds the list of model rates.
            const configuredLimits = [...(cap?.value ?? []), ...(rates?.value ?? [])];
            return {metrics,
                ...(metrics.length === 0 ? {quotaAvailability: 'awaiting_data'} : {}),
                ...(dataRefreshedAt !== undefined ? {dataRefreshedAt} : {}),
                ...(configuredLimits.length > 0 ? {configuredLimits} : {}),
                ...(id === 'openai-api' && rates ? {limitsProjectId: projectId} : {}),
                ...(rates?.status ? {limitsStatus: rates.status} : {})};
        },
    };
}
