// Administrative reporting parsers. Amounts are USD, never inferred from tokens.
import {ProviderError} from './errors.js';

export const OPENAI_PROJECT_PATTERN = /^proj_[A-Za-z0-9_-]{1,100}$/;

export function changed() {
    return new ProviderError('provider_changed', 'the reporting reply has unexpected fields');
}
const number = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const usd = value => typeof value === 'string' && value.toUpperCase() === 'USD';

export function monthBounds(now) {
    const date = new Date(now);
    return {start: Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1),
        end: Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1)};
}

export function spendMetric(amount, now) {
    if (!number(amount)) throw changed();
    return {id: 'api-spend', kind: 'spend', amount, currency: 'USD', window: 'month',
        resetsAt: monthBounds(now).end};
}

/** OpenAI returns dollar amounts in buckets. Anthropic returns rows in decimal cents. */
export function parseCostPage(id, body) {
    if (!Array.isArray(body?.data) || typeof body.has_more !== 'boolean') throw changed();
    if (id === 'anthropic-api' && body.data.length === 0 && body.data_refreshed_at === null)
        throw new ProviderError('network', 'the cost report has no data for the requested period');
    let amount = 0;
    if (id === 'openai-api') {
        for (const bucket of body.data) {
            if (!Array.isArray(bucket?.results)) throw changed();
            for (const result of bucket.results) {
                if (!usd(result?.amount?.currency) || !number(result.amount.value)) throw changed();
                amount += result.amount.value;
            }
        }
    } else {
        for (const row of body.data) {
            const cost = row?.cost;
            if (!usd(cost?.currency) || typeof cost.amount !== 'string' || !/^\d+(?:\.\d+)?$/.test(cost.amount)) throw changed();
            amount += Number(cost.amount) / 100;
        }
    }
    if (!number(amount)) throw changed();
    const next = body.next_page;
    if (body.has_more && (typeof next !== 'string' || next.length < 1 || next.length > 512 || !/^[\x21-\x7e]+$/.test(next))) throw changed();
    return {amount, next: body.has_more ? next : null};
}

export function parseSpendLimit(body) {
    if (!usd(body?.currency) || body.interval !== 'month' || !number(body.threshold_amount)) throw changed();
    return body.enforcement?.status === 'enforcing' && body.threshold_amount > 0 ? body.threshold_amount / 100 : null;
}
