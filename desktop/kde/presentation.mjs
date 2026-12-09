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
