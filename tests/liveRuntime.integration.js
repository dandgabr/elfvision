
import {openCredentialStore} from '../lib/services/credentialStore.js';
import {API_KEY, credentialAddress} from '../lib/services/secrets.js';
import {openPortableProfile} from '../lib/services/portableProfile.js';
import {bindLiveCredential, openLiveRuntime, runLiveCommand} from '../lib/services/liveRuntime.js';
import {openPortableMonitor} from '../lib/services/portableMonitor.js';
import {assertEqual} from './harness.js';
import {editAccount} from '../lib/services/portableAccounts.js';

const profile = openPortableProfile();
const lease = await profile.acquire();
const id = 'command-code';
const address = credentialAddress(id, API_KEY);
try {
    await profile.initialize();
    await profile.update(config => ({...config, connectors: [{id, providerId: id, label: 'Test', username: ''}]}));
    const credentials = await openCredentialStore();
    await credentials.create(address, 'synthetic-live-key', 'Synthetic live connector');
} finally {
    lease.close();
}
await bindLiveCredential(id);
let fetches = 0;
const run = command => runLiveCommand(command, {
    providerFactory: (connectorId, {deps}) => ({
        id: connectorId, name: 'Command Code', intervalMs: 300000,
        async fetch() {
            fetches++;
            assertEqual(await deps.lookupSecret(), 'synthetic-live-key');
            return {metrics: [{id: 'balance', kind: 'money', balance: 10, currency: 'USD'}]};
        },
    }),
});

const empty = await run('status');
assertEqual(empty.connectors, []);
assertEqual(fetches, 0);
const fresh = await run('refresh');
assertEqual(fresh.mode, 'live');
assertEqual(fresh.connectors[0].metrics[0].amount, '10');
assertEqual(fetches, 1);
assertEqual(await run('status'), fresh);
assertEqual(fetches, 1);
assertEqual(JSON.stringify(fresh).includes('synthetic-live-key'), false);

let locked = true;
let vaultGeneration = 0;
let lookup;
const starting = await openPortableMonitor({poll: false, runtimeFactory: () => openLiveRuntime({
    async openStore() {
        if (locked)
            throw Object.assign(new Error('Synthetic locked vault'), {code: 'locked'});
        const generation = vaultGeneration;
        const vault = await openCredentialStore();
        return {...vault, read(...args) {
            if (generation !== vaultGeneration)
                throw Object.assign(new Error('Synthetic vault restart'), {code: 'owner_changed'});
            return vault.read(...args);
        }};
    },
    providerFactory: (connectorId, {deps}) => {
        lookup = deps.lookupSecret;
        return {
            id: connectorId, name: 'Command Code', intervalMs: 300000,
            async fetch() {
                assertEqual(await deps.lookupSecret(), 'synthetic-live-key');
                return {metrics: [{id: 'balance', kind: 'money', balance: 11, currency: 'USD'}]};
            },
        };
    },
})});
try {
    assertEqual(await starting.retryCredentials(), true);
    locked = false;
    assertEqual(await starting.retryCredentials(), false);
    await starting.refresh();
    assertEqual(starting.snapshot().connectors[0].metrics[0].amount, '11');
    vaultGeneration++;
    assertEqual(await lookup(), 'synthetic-live-key');
} finally {
    await starting.close();
}

const createdId = await editAccount('add', 'command-code');
await editAccount('key', createdId, {key: 'synthetic-second-key'});
const before = await profile.load();
const store = await openCredentialStore();
const source = before.bindings[createdId];
const destination = (await store.collections()).find(path => path !== source.collection);
await editAccount('move', createdId, {collection: destination});
const moved = await profile.load();
assertEqual(moved.bindings[createdId].collection, destination);
assertEqual(moved.transfers[createdId].published, true);
assertEqual((await store.read(credentialAddress(createdId, API_KEY), source)).value, 'synthetic-second-key');
await store.remove(credentialAddress(createdId, API_KEY), moved.bindings[createdId]);
try {
    await editAccount('remove-origin', createdId);
    throw new Error('origin deletion should have failed');
} catch (error) {
    assertEqual(error.code, 'destination_unavailable');
}
assertEqual((await store.read(credentialAddress(createdId, API_KEY), source)).value, 'synthetic-second-key');
await editAccount('forget-origin', createdId);
await bindLiveCredential(createdId, source.collection);
await editAccount('move', createdId, {collection: destination});
await editAccount('remove-origin', createdId);
assertEqual(await store.read(credentialAddress(createdId, API_KEY), source), null);
assertEqual((await profile.load()).transfers[createdId], undefined);
await editAccount('pause', createdId);
assertEqual((await profile.load()).paused.includes(createdId), true);
await editAccount('remove', createdId);
assertEqual((await profile.load()).connectors.some(row => row.id === createdId), false);
print("PASS live cache isolation and credential binding");
