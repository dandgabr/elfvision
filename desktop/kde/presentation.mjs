export function accountRows(config, demo, readings, online, now = Date.now()) {
    const saved = demo ? config.demo : config;
    const configured = config.profile && typeof saved?.connectors?.length === 'number';
    const telemetry = Array.from(readings);
    const byId = new Map(telemetry.map(row => [row.id, row]));
    const providers = new Map(Array.from(config.providers ?? [], provider => [provider.id, provider.name]));
    let accounts = configured ? Array.from(saved.connectors) : telemetry;
    if (configured && demo) {
        const order = new Map((saved.order ?? []).map((id, index) => [id, index]));
        accounts = accounts.slice().sort((a, b) => (order.get(a.id) ?? accounts.length) - (order.get(b.id) ?? accounts.length));
    }
    const connected = new Set(saved?.connected ?? []);
    return accounts.map(account => {
        const reading = byId.get(account.id);
        const fetched = Date.parse(reading?.fetchedAt);
        const expired = reading?.freshness === 'expired' || (Number.isFinite(fetched) && now - fetched >= 24 * 60 * 60 * 1000);
        const paused = configured && (demo ? !connected.has(account.id) : account.paused);
        const credentialState = reading?.credentialState ||
            (account.credentialState === 'credential_unbound' ? account.credentialState : '');
        return {
            id: account.id,
            providerId: account.providerId,
            label: account.label || providers.get(account.providerId) || account.providerId || account.id,
            state: paused ? 'paused' : reading?.state || (credentialState ? 'auth_required' : 'pending'),
            credentialState: paused ? '' : credentialState,
            reason: paused ? '' : reading?.reason ?? '',
            freshness: expired ? 'expired' : reading?.freshness === 'fresh' && !online ? 'stale' : reading?.freshness || '',
            fetchedAt: reading?.fetchedAt ?? '',
            metrics: expired ? [] : Array.from(reading?.metrics ?? []),
        };
    });
}

const severityRank = {ok: 0, warning: 1, critical: 2};

export function headlineMetric(metrics, rules) {
    let best = null;
    let money = null;
    for (const metric of metrics) {
        if (!money && metric.currency && typeof metric.amount === 'string' && Number.isFinite(Number(metric.amount)))
            money = metric;
        if (!Number.isFinite(metric.percentUsed))
            continue;
        const priority = severityRank[quotaSeverity(metric, rules)];
        const bestPriority = severityRank[quotaSeverity(best, rules)];
        if (!best || priority > bestPriority || (priority === bestPriority &&
            (metric.percentUsed > best.percentUsed || (metric.percentUsed === best.percentUsed &&
            (metric.windowSecs ?? Infinity) < (best.windowSecs ?? Infinity)))))
            best = metric;
    }
    return best ?? money;
}

const windowOrder = {session: 0, week: 1};

export function cardMetrics(metrics, rules) {
    const rank = metric => windowOrder[metric.window] ?? 2;
    const ordered = metrics.slice().sort((first, second) => rank(first) - rank(second));
    if (!ordered.length)
        return ordered;
    const preferred = ordered.filter(metric => rank(metric) === rank(ordered[0]));
    const first = headlineMetric(preferred, rules) ?? preferred[0];
    ordered.splice(ordered.indexOf(first), 1);
    return [first, ...ordered];
}

export function quotaSeverity(metric, rules, neutral = false) {
    if (neutral || !Number.isFinite(metric?.percentUsed))
        return 'ok';
    const type = metric.kind === 'money' ? 'credits' : metric.window;
    const rule = rules?.thresholds?.[type];
    const critical = rule?.percent ?? 95;
    const warning = Math.min(rule?.warningPercent ?? 80, critical - 1);
    return metric.percentUsed >= critical ? 'critical' : metric.percentUsed >= warning ? 'warning' : 'ok';
}

export function latestReading(rows) {
    return rows.reduce((latest, row) => Math.max(latest, Date.parse(row.fetchedAt) || 0), 0);
}

function accountIds(value) {
    if (typeof value === 'string') {
        try {
            value = JSON.parse(value);
        } catch (error) {
            return [];
        }
    }
    return Array.from(new Set(Array.isArray(value) ? value.filter(id => typeof id === 'string') : []));
}

export function preferredMetric(metrics, rules, preference) {
    if (preference === 'session' || preference === 'week') {
        const alternative = preference === 'session' ? 'week' : 'session';
        for (const window of [preference, alternative]) {
            const match = headlineMetric(metrics.filter(metric => metric.window === window), rules);
            if (match)
                return match;
        }
    }
    // The preference means highest usage. Alert severity is calculated separately.
    return headlineMetric(metrics);
}

export function accountAttention(row, rules) {
    const metric = headlineMetric(row.metrics, rules);
    const neutral = row.freshness !== 'fresh' || row.state !== 'ok' || Boolean(row.credentialState);
    const severity = quotaSeverity(metric, rules, neutral);
    const hasError = Boolean(row.credentialState) || !['ok', 'pending', 'paused'].includes(row.state);
    const priority = severity === 'critical' ? 4 : severity === 'warning' ? 3 : hasError ? 2 : !neutral && metric ? 1 : 0;
    return {priority, severity, metric};
}

export function indicatorProjection({rows, rules, selection, count = 3, metricPreference}) {
    const active = rows.filter(row => row.state !== 'paused').map(row => {
        const {priority, severity, metric: urgent} = accountAttention(row, rules);
        const metric = preferredMetric(row.metrics, rules, metricPreference);
        return {row, priority, severity, urgent, metric};
    });
    const byId = new Map(active.map(item => [item.row.id, item]));
    const selected = accountIds(selection).map(id => byId.get(id)).filter(Boolean);
    // Equal-priority accounts keep their configured order except when fresh usage differs.
    const ordered = selected.length ? selected : active.slice().sort((a, b) => b.priority - a.priority ||
        (a.priority === 1 || a.priority >= 3 ? (b.urgent?.percentUsed ?? -1) - (a.urgent?.percentUsed ?? -1) : 0));
    const limit = Number.isFinite(count) ? Math.max(1, Math.min(5, Math.trunc(count))) : 3;
    return {items: ordered.slice(0, limit), activeCount: active.length};
}

export function indicatorFit(items, activeCount, mode, budget, spacing, overflowWidths) {
    for (let count = items.length; count > 0; count--) {
        const overflow = Math.max(0, activeCount - count);
        for (const compact of mode === 'always' ? [true] : mode === 'never' ? [false] : [false, true]) {
            const field = compact ? 'compact' : 'full';
            const itemWidth = items.slice(0, count).reduce((total, item) => total + item[field], 0);
            const width = itemWidth + spacing * (count - 1) + (overflow ? spacing + overflowWidths[count] : 0);
            if (width <= budget)
                return {count, compact, overflow, width};
        }
    }
    return {count: 0, compact: false, overflow: activeCount, width: 0};
}

export function popupRows(rows, order, hidden) {
    const rank = new Map(accountIds(order).map((id, index) => [id, index]));
    const excluded = new Set(accountIds(hidden));
    return rows.filter(row => !excluded.has(row.id)).sort((first, second) =>
        (rank.get(first.id) ?? rank.size) - (rank.get(second.id) ?? rank.size));
}

export function cardExpanded(autoOpen, attention, state, manual) {
    return manual?.state === state ? manual.expanded : autoOpen && attention;
}
