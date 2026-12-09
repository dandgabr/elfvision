import GLib from 'gi://GLib';

import {runDemoCommand} from '../lib/services/demoRuntime.js';

const reps = Number(GLib.getenv('ELFVISION_BENCHMARK_SAMPLES') ?? '20');
if (!Number.isInteger(reps) || reps < 5 || reps > 10000)
    throw new Error('Choose 5–10000 samples.');

function percentile(samples, fraction) {
    const ordered = [...samples].sort((left, right) => left - right);
    return ordered[Math.ceil(samples.length * fraction) - 1];
}

for (const count of [1, 32]) {
    let calls = 0;
    const providers = Array.from({length: count}, (_, index) => ({
        id: `fixture-${index}`, name: 'Synthetic benchmark connector', intervalMs: 300000,
        async fetch() {
            calls++;
            return {metrics: [{id: 'week', kind: 'percent', window: 'week', percentUsed: 10}]};
        },
    }));
    const options = {providers};
    await runDemoCommand('refresh', options);
    calls = 0;
    const refresh = [];
    const cache = [];
    for (let index = 0; index < reps; index++) {
        let start = GLib.get_monotonic_time();
        const snapshot = await runDemoCommand('refresh', options);
        refresh.push((GLib.get_monotonic_time() - start) / 1000);
        start = GLib.get_monotonic_time();
        const cached = await runDemoCommand('status', options);
        cache.push((GLib.get_monotonic_time() - start) / 1000);
        if (snapshot.connectors.length !== count || cached.connectors.length !== count)
            throw new Error('Benchmark snapshot dropped connectors');
    }
    if (calls !== count * reps)
        throw new Error('Benchmark performed extra queries');
    print(JSON.stringify({connectors: count, samples: reps, providerCalls: calls,
        refreshP95Ms: percentile(refresh, 0.95), refreshP99Ms: percentile(refresh, 0.99),
        cacheP95Ms: percentile(cache, 0.95), cacheP99Ms: percentile(cache, 0.99)}));
}
