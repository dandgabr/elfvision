import {runDemoCommand} from '../lib/services/demoRuntime.js';

let fetches = 0;
const options = {providers: [{
    id: 'codex',
    name: 'Codex',
    intervalMs: 300000,
    async fetch() {
        fetches++;
        return {metrics: [{id: 'week', kind: 'percent', window: 'week', percentUsed: 10}]};
    },
}]};

function check(condition, message) {
    if (!condition)
        throw new Error(message);
}

const empty = await runDemoCommand('status', options);
check(empty.connectors.length === 0 && fetches === 0, 'empty status must not collect');
const fresh = await runDemoCommand('refresh', options);
check(fresh.connectors.length === 1 && fetches === 1, 'refresh must collect once');
const cached = await runDemoCommand('status', options);
check(JSON.stringify(cached) === JSON.stringify(fresh) && fetches === 1, 'cached status must not collect');
