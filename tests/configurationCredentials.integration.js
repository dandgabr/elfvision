// Run through disconnectSecrets.sh for a private bus, keyring and configuration directory.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {watchConfiguration} from '../lib/prefs/configurationClient.js';
import {openCredentialStore} from '../lib/services/credentialStore.js';
import {localConfigPath, readLocalConfig} from '../lib/services/localConfig.js';
import {privateSessionBus} from '../lib/services/portableBus.js';
import {openPortableProfile} from '../lib/services/portableProfile.js';
import {API_KEY, credentialAddress} from '../lib/services/secrets.js';
import {assertEqual, assertTrue} from './harness.js';

const key = 'synthetic-config1-api-key';
const oauth = {clientId: 'synthetic-config1-client', clientSecret: 'synthetic-config1-oauth-secret'};
const name = 'io.github.dandgabr.Elfvision.Config1';
const path = '/io/github/dandgabr/Elfvision/Config1';

for (const [name, path] of Object.entries({HOME: '/work/home', XDG_RUNTIME_DIR: '/work/runtime',
    XDG_CONFIG_HOME: '/work/config', XDG_DATA_HOME: '/work/data', XDG_CACHE_HOME: '/work/cache', XDG_STATE_HOME: '/work/state'}))
    assertEqual(GLib.getenv(name) === path, true, 'Run this fixture through disconnectSecrets.sh');
assertTrue(/^unix:(?:path|abstract)=\/work\/runtime\/[^,;]+(?:,guid=[a-f0-9]+)?$/.test(GLib.getenv('DBUS_SESSION_BUS_ADDRESS') ?? ''),
    'Run this fixture on the sandbox session bus');

function assertRedacted(response, values) {
    const serialized = JSON.stringify(response);
    assertTrue(values.every(value => !serialized.includes(value)), 'Config1 exposed private input');
}

async function waitFor(read, description) {
    const deadline = GLib.get_monotonic_time() + 4 * GLib.USEC_PER_SEC;
    while (GLib.get_monotonic_time() < deadline) {
        const value = await read();
        if (value)
            return value;
        await new Promise(resolve => GLib.timeout_add(GLib.PRIORITY_DEFAULT, 25, () => {
            resolve();
            return GLib.SOURCE_REMOVE;
        }));
    }
    throw new Error(`Timed out waiting for ${description}`);
}

async function withHost(run) {
    const host = Gio.Subprocess.new(['/repo/elfvision', 'configure-service'], Gio.SubprocessFlags.NONE);
    let document;
    const client = watchConfiguration(value => { document = value; });
    let completed = false;
    try {
        await waitFor(() => document, 'the configuration host');
        const value = await run(client, document);
        completed = true;
        return value;
    } finally {
        client.close();
        host.send_signal(15);
        host.wait(null);
        if (completed)
            assertTrue(host.get_successful(), 'Configuration host did not shut down cleanly');
    }
}

async function submit(client, request, value, {beforeSubmit, privateValues = [value]} = {}) {
    const {id} = await client.begin({...request, mode: 'live'});
    const operationIn = state => waitFor(async () => {
        const current = await client.operation(id);
        if (current.state === 'failed' || current.state === 'cancelled')
            throw new Error(`${request.action} operation ${current.state} (${current.error ?? 'no error code'})`);
        return current.state === state ? current : null;
    }, `${request.action} operation to reach ${state}`);
    assertEqual((await operationIn('input')).kind, request.action);
    beforeSubmit?.(id);
    const response = await client.submit(id, value);
    assertEqual(response.state, 'pending');
    assertRedacted(response, privateValues);
    const completed = await operationIn('succeeded');
    client.finish(id);
    assertRedacted(completed, privateValues);
    return completed.result;
}

function assertPrivateOperation(id) {
    const other = privateSessionBus({managed: true});
    try {
        const result = other.call_sync(name, path, name, 'GetOperation', new GLib.Variant('(s)', [id]),
            new GLib.VariantType('(s)'), Gio.DBusCallFlags.NO_AUTO_START, 1000, null);
        assertEqual(JSON.parse(result.deep_unpack()[0]).error, 'not_found');
    } finally {
        other.close_sync(null);
    }
}

const {connector, sibling, revision} = await withHost(async (client, initial) => {
    const add = async (document, label) => {
        const result = await client.apply({revision: document.revision, action: 'add', mode: 'live', provider: 'command-code', label});
        return [result, result.connectors.find(entry => entry.label === label).id];
    };
    const [next, connector] = await add(initial, 'Config1 credential fixture');
    const [before, sibling] = await add(next, 'Config1 sibling fixture');
    assertEqual(before.connectors.find(entry => entry.id === connector).credentialState, 'credential_unbound');
    const enrolled = await submit(client, {revision: before.revision, action: 'key', connector}, key,
        {beforeSubmit: assertPrivateOperation});
    assertEqual([enrolled.result, enrolled.connector], ['key', connector]);
    assertTrue(enrolled.revision > before.revision, 'Key enrollment did not advance the profile revision');

    const configured = await submit(client, {revision: enrolled.revision, action: 'oauth-client', provider: 'codex'},
        JSON.stringify(oauth), {privateValues: Object.values(oauth)});
    assertEqual(configured.result, 'oauth-client');
    return {connector, sibling, revision: configured.revision};
});

await withHost(async (_client, restarted) => {
    assertEqual(restarted.revision, revision);
    assertEqual(restarted.connectors.find(entry => entry.id === connector).credentialState, 'bound');
    assertEqual(restarted.connectors.find(entry => entry.id === sibling).credentialState, 'credential_unbound');
    assertRedacted(restarted, [key, ...Object.values(oauth)]);

    const profile = await openPortableProfile().load();
    const store = await openCredentialStore();
    const binding = profile.bindings[connector];
    assertTrue(binding?.bindingId, 'The profile did not persist the exact keyring binding');
    assertTrue((await store.read(credentialAddress(connector, API_KEY), binding))?.value === key,
        'The persisted binding did not resolve to the submitted key');
    assertTrue(await store.read(credentialAddress(sibling, API_KEY)) === null, 'Key enrollment affected a sibling connector');
    const localConfig = readLocalConfig();
    assertEqual(localConfig.problems, []);
    assertTrue(localConfig.providers.codex?.clientId === oauth.clientId && localConfig.providers.codex?.clientSecret === oauth.clientSecret,
        'The OAuth client details did not survive the restart');
    const info = Gio.File.new_for_path(localConfigPath()).query_info('unix::mode', Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
    assertEqual(info.get_attribute_uint32('unix::mode') & 0o777, 0o600);
});

print('PASS Config1 private key enrollment, exact binding across a host restart and OAuth client setup');
