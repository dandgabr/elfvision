import {createTokenManager} from '../lib/oauth/tokenManager.js';
import {openRotationJournal} from '../lib/services/rotationJournal.js';
import {assertEqual, test, tmpDir} from './harness.js';

test('rotation journal: a restarted process only accepts a confirmed generation', async () => {
    const directory = tmpDir();
    const first = openRotationJournal(directory, 'codex');
    const id = await first.begin('gen');
    const restarted = openRotationJournal(directory, 'codex');
    let blocked;
    try {
        await restarted.reconcile({rotationId: 'older'});
    } catch (error) {
        blocked = error.code;
    }
    assertEqual(blocked, 'reconnect');
    const other = openRotationJournal(directory, 'claude');
    assertEqual(await other.reconcile(null), undefined);
    await restarted.reconcile({rotationId: id, gen: 'gen'});
    const next = await restarted.begin('gen');
    assertEqual(next === id, false);
    assertEqual(await restarted.cancel(next), undefined);
    assertEqual(await first.reconcile(null), undefined);
});

test('rotation journal: a lost remote result cannot trigger another refresh', async () => {
    const directory = tmpDir();
    const stored = {gen: 'test-gen', access: 'synthetic-access', refresh: 'synthetic-refresh', expiresAt: 0};
    let requests = 0;
    const makeTokens = () => createTokenManager({
        now: () => 1000,
        load: async () => stored,
        save: async () => { throw new Error('no write expected'); },
        rotationJournal: openRotationJournal(directory, 'codex'),
        refreshCall: async (_refresh, beforeSend) => {
            await beforeSend();
            requests++;
            throw new Error('synthetic network loss');
        },
    });

    for (const code of ['network', 'reconnect']) {
        try {
            await makeTokens().accessToken();
            throw new Error('token unexpectedly returned');
        } catch (error) {
            assertEqual(error.code, code);
        }
    }
    assertEqual(requests, 1);
});
