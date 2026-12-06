/* global ARGV */
import System from 'system';

import {providerMeta} from '../lib/core/providerRegistry.js';
import {terminalLogin} from '../tools/elfvision-accounts.js';

const [provider, expected] = ARGV;
let exchanges = 0;
try {
    await terminalLogin(providerMeta(provider), {
        timeoutSecs: expected === 'timeout' ? 1 : 10,
        readConfig: async () => ({clientId: 'synthetic-client', redirectPort: 0, redirectHost: '127.0.0.1'}),
        makeHttp: () => ({async request() {
            exchanges++;
            return {status: 200, json: {access_token: 'synthetic-opaque-access', refresh_token: 'synthetic-opaque-refresh'}};
        }}),
    });
    if (expected !== 'success' || exchanges !== 1)
        throw new Error('unexpected OAuth result');
    print('PASS terminal OAuth exchange');
} catch (error) {
    if (error.code !== expected || exchanges !== 0)
        throw error;
    print(`PASS terminal OAuth ${expected}`);
}
System.exit(0);
