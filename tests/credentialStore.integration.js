import Secret from 'gi://Secret';

import {openCredentialStore} from '../lib/services/credentialStore.js';
import {API_KEY, credentialAddress} from '../lib/services/secrets.js';
import {assertEqual} from './harness.js';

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
assertEqual((await store.read(address, {...initial.reference, owner: ':1.9999', busId: 'unrelated'})).value, initial.value);
assertEqual(await store.replace(address, initial.reference, 'wrong', 'should-not-write'), false);
assertEqual(await store.replace(address, initial.reference, initial.value, 'synthetic-key-next'), true);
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
