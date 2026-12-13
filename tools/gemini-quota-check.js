/* global TextDecoder, ARGV, print, printerr */
// Opt-in contract check. Supply a short-lived OAuth token on stdin.
import GioUnix from 'gi://GioUnix';
import System from 'system';
import {createGeminiQuotaProvider} from '../lib/providers/geminiQuota.js';
import {GEMINI_PROJECT_NUMBER, GEMINI_QUOTA_HOSTS} from '../lib/core/geminiQuota.js';
import {createHttp} from '../lib/services/http.js';

async function main() {
    const [projectNumber] = ARGV;
    if (ARGV.length !== 1 || !GEMINI_PROJECT_NUMBER.test(projectNumber)) {
        printerr('Usage: gjs -m tools/gemini-quota-check.js PROJECT_NUMBER < OAUTH_TOKEN');
        return 2;
    }
    const input = new GioUnix.InputStream({fd: 0, close_fd: false});
    const buffer = new Uint8Array(8193);
    let offset = 0;
    while (offset < buffer.length) {
        const chunk = input.read_bytes(buffer.length - offset, null).get_data();
        if (!chunk.length) break;
        buffer.set(chunk, offset);
        offset += chunk.length;
        if (chunk.includes(10)) break;
    }
    const token = new TextDecoder().decode(buffer.subarray(0, offset)).trim();
    buffer.fill(0);
    if (offset >= 8193 || !/^[A-Za-z0-9._~-]{20,8192}$/.test(token)) {
        printerr('A short-lived OAuth access token is required on stdin.');
        return 2;
    }
    const http = createHttp({allowedHosts: GEMINI_QUOTA_HOSTS});
    const provider = createGeminiQuotaProvider({projectNumber, http, tokens: {accessToken: async () => token}});
    try {
        const {metrics, limitsStatus, dataRefreshedAt} = await provider.fetch();
        print(JSON.stringify({status: limitsStatus ?? (metrics.length ? 'matched' : 'unavailable'),
            dataRefreshedAt: Number.isFinite(dataRefreshedAt) ? new Date(dataRefreshedAt).toISOString() : null,
            samples: metrics.map(({pool, percentUsed}) => ({quota: pool.name, percentUsed}))}));
        return metrics.length && !limitsStatus ? 0 : 1;
    } finally {
        provider.dispose();
    }
}

let status;
try { status = await main(); }
catch (error) {
    printerr('The Google Cloud quota check failed.');
    status = 1;
}
System.exit(status);
