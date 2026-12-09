// Fixed, read-only endpoints for organization costs.
import {KEY_PATTERN} from '../core/commandCode.js';
import {credentialLookupError, ProviderError, errorForStatus} from '../core/errors.js';
import {changed, monthBounds, parseCostPage, parseSpendLimit, spendMetric} from '../core/apiUsage.js';

const HOSTS = {'openai-api': 'api.openai.com', 'anthropic-api': 'api.anthropic.com'};
const MAX_PAGES = 10;

function lacksReportingPermission(id, {status, json}) {
    if (status === 403) return true;
    if (status !== 401) return false;
    const error = json?.error;
    return id === 'openai-api' ? error?.code === 'insufficient_permissions'
        : error?.type === 'authentication_error' && typeof error.message === 'string' &&
            error.message.startsWith('The Admin API requires an Admin API key');
}

export function createApiUsageProvider({id, name, http, getKey, now = Date.now}) {
    if (!Object.hasOwn(HOSTS, id)) throw changed();
    let disposed = false;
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
            const ask = async path => {
                check(context);
                let reply;
                try {
                    reply = await http.request(`https://${HOSTS[id]}${path}`, {
                        method: 'GET', headers, context, maxBytes: 1024 * 1024});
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
            const base = id === 'openai-api' ?
                `/v1/organization/costs?start_time=${bounds.start / 1000}&end_time=${Math.floor(timestamp / 1000)}&bucket_width=1d&limit=31` :
                `/v1/organizations/analytics/cost?starting_at=${encodeURIComponent(new Date(bounds.start).toISOString())}&ending_at=${encodeURIComponent(new Date(timestamp).toISOString())}`;
            let cursor = null, total = 0;
            const seen = new Set();
            for (let page = 0; page < MAX_PAGES; page++) {
                const parsed = parseCostPage(id, await ask(base + (cursor === null ? '' : `&page=${encodeURIComponent(cursor)}`)));
                total += parsed.amount;
                if (parsed.next === null) {
                    const metric = spendMetric(total, timestamp);
                    if (id === 'openai-api') {
                        // The limit is optional: its failure must not discard the cost already read.
                        let limit = null;
                        try { limit = await ask('/v1/organization/spend_limit'); }
                        catch (_error) { check(context); }
                        if (limit !== null) {
                            let amount = null;
                            try { amount = parseSpendLimit(limit); } catch (_error) { /* unknown shape: no limit */ }
                            if (amount !== null) metric.limit = amount;
                        }
                    }
                    return {metrics: [metric]};
                }
                if (seen.has(parsed.next)) throw changed();
                seen.add(parsed.next);
                cursor = parsed.next;
            }
            throw changed();
        },
    };
}
