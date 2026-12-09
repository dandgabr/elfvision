import GLib from 'gi://GLib';
import Secret from 'gi://Secret';

import {openCredentialStore} from '../lib/services/credentialStore.js';
import {lookupHarnessCredential} from '../lib/services/harnessCredentials.js';
import {API_KEY, credentialAddress} from '../lib/services/secrets.js';
import {assertEqual, assertTrue} from './harness.js';

for (const [name, path] of Object.entries({HOME: '/work/home', XDG_RUNTIME_DIR: '/work/runtime',
    XDG_CONFIG_HOME: '/work/config', XDG_DATA_HOME: '/work/data', XDG_CACHE_HOME: '/work/cache', XDG_STATE_HOME: '/work/state'}))
    assertTrue(GLib.getenv(name) === path, 'Run this fixture through disconnectSecrets.sh');
assertTrue(/^unix:(?:path|abstract)=\/work\/runtime\/[^,;]+(?:,guid=[a-f0-9]+)?$/.test(GLib.getenv('DBUS_SESSION_BUS_ADDRESS') ?? ''),
    'Run this fixture on the sandbox session bus');

const store = await openCredentialStore();
const address = credentialAddress('command-code', API_KEY);
assertEqual(await store.read(address), null);
const initial = await store.create(address, 'synthetic-provider-key', 'Elfvision test');
assertEqual(await store.read(address, initial.reference), initial);
for (const reference of [{...initial.reference, bindingId: undefined, owner: ':1.9999'}, {...initial.reference, bindingId: undefined, busId: 'unrelated'}]) {
    try {
        await store.read(address, reference);
        throw new Error('old binding unexpectedly accepted');
    } catch (error) {
        assertEqual(error.code, 'binding_changed');
    }
}
const previousSession = {...initial.reference, owner: ':1.9999', busId: 'unrelated'};
assertEqual((await store.read(address, previousSession)).value, initial.value);
const renumbered = {...previousSession, item: `${initial.reference.collection}/old_item_path`};
assertEqual(await store.read(address, renumbered), initial);
assertEqual(await store.read(address, {...initial.reference, item: renumbered.item}), null);
try {
    await store.read(address, {...renumbered, collection: `${initial.reference.collection}_other`});
    throw new Error('binding unexpectedly resolved in another collection');
} catch (error) {
    assertEqual(error.code, 'binding_changed');
}
assertEqual(await store.replace(address, initial.reference, 'wrong', 'should-not-write'), false);
assertEqual(await store.replace(address, renumbered, initial.value, 'synthetic-key-next'), true);
assertEqual((await store.read(address, initial.reference)).value, 'synthetic-key-next');

const contents = Secret.Value.new('synthetic-conflict', -1, 'text/plain');
const service = Secret.Service.get_sync(Secret.ServiceFlags.OPEN_SESSION, null);
const collection = Secret.Collection.for_alias_sync(service, Secret.COLLECTION_DEFAULT, Secret.CollectionFlags.NONE, null);
const target = (await store.collections()).find(path => path !== initial.reference.collection);
const transferred = await store.copy(address, initial.reference, target, '12345678-0000-4000-8000-000000000001', 'Synthetic copy');
assertEqual(await store.copy(address, initial.reference, target, '12345678-0000-4000-8000-000000000001', 'Synthetic copy'), transferred);
assertEqual((await store.read(address, transferred)).value, 'synthetic-key-next');
assertEqual((await store.read(address, initial.reference)).value, 'synthetic-key-next');
await store.remove(address, transferred);
Secret.Item.create_sync(collection, address.schema, address.attributes, 'Synthetic duplicate', contents, Secret.ItemCreateFlags.NONE, null);
try {
    await store.read(address);
    throw new Error('duplicate unexpectedly accepted');
} catch (error) {
    assertEqual(error.code, 'ambiguous');
}
assertEqual((await store.read(address, initial.reference)).value, 'synthetic-key-next');
await store.remove(address, initial.reference);
assertEqual(await store.read(address, initial.reference), null);
assertEqual((await store.read(address)).value, 'synthetic-conflict');
await store.remove(address, (await store.read(address)).reference);
print('PASS exact Secret Service CRUD, compare-and-swap and duplicate rejection');

const toolSchema = new Secret.Schema('org.elfvision.SyntheticTool', Secret.SchemaFlags.NONE, {
    service: Secret.SchemaAttributeType.STRING,
    account: Secret.SchemaAttributeType.STRING,
});
const toolValue = Secret.Value.new(JSON.stringify({token: {access_token: 'synthetic-tool-token'}}), -1, 'application/json');
Secret.Item.create_sync(collection, toolSchema, {service: 'unrelated', account: 'fixture'},
    'Unrelated synthetic item', toolValue, Secret.ItemCreateFlags.NONE, null);
assertEqual(await lookupHarnessCredential('antigravity'), null);
Secret.Item.create_sync(collection, toolSchema, {service: 'gemini', account: 'first'},
    'Synthetic Antigravity item', toolValue, Secret.ItemCreateFlags.NONE, null);
assertTrue(await lookupHarnessCredential('antigravity') === 'synthetic-tool-token',
    'Antigravity must read its exact service under a different schema with JSON content');
Secret.Item.create_sync(collection, toolSchema, {service: 'gemini', account: 'second'},
    'Second synthetic Antigravity item', toolValue, Secret.ItemCreateFlags.NONE, null);
try {
    await lookupHarnessCredential('antigravity');
    throw new Error('duplicate Antigravity item unexpectedly accepted');
} catch (error) {
    assertEqual(error.code, 'ambiguous');
}
print('PASS Antigravity credential lookup by exact service and duplicate rejection');
