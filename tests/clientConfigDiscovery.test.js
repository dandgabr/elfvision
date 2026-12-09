import {test, assertEqual, assertTrue} from './harness.js';
import {createClientConfigDiscovery} from '../lib/services/clientConfigDiscovery.js';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

test('OAuth client discovery: the UI runner starts only the selected provider helper and suppresses output', async () => {
    let argv, forced = 0;
    const discovery = createClientConfigDiscovery({extensionPath: '/extension', spawn: args => {
        argv = args;
        return {wait_check_async: async () => true, force_exit: () => forced++};
    }});
    assertTrue(await discovery.run('claude'));
    assertEqual(argv, ['python3', '-I', '/extension/tools/import-client-ids.py', 'claude']);
    assertEqual(forced, 1);
});

test('OAuth client discovery: unsupported providers never spawn a process', async () => {
    let spawned = false;
    const discovery = createClientConfigDiscovery({extensionPath: '/extension', spawn: () => { spawned = true; }});
    let unsupported = false;
    try { await discovery.run('openai-api'); } catch (error) { unsupported = error.code === 'unsupported'; }
    assertTrue(unsupported && !spawned);
});

test('OAuth client discovery: cancelled helpers leave no probe files', async () => {
    const cancellable = new Gio.Cancellable();
    let scratch;
    let complete;
    const exit = new Promise(resolve => { complete = resolve; });
    const discovery = createClientConfigDiscovery({extensionPath: '/extension', spawn: (_args, directory) => {
        scratch = directory;
        const nested = Gio.File.new_for_path(GLib.build_filenamev([scratch, 'probe']));
        nested.make_directory(null);
        GLib.file_set_contents(nested.get_child('fixture').get_path(), 'synthetic data');
        return {wait_check_async: () => exit, force_exit: complete};
    }});
    const running = discovery.run('codex', {cancellable});
    cancellable.cancel();
    assertEqual(await running.catch(error => error.code), 'cancelled');
    assertTrue(!Gio.File.new_for_path(scratch).query_exists(null));
});

test('OAuth client discovery: staged local and public searches have explicit sources', async () => {
    let argv;
    const discovery = createClientConfigDiscovery({extensionPath: '/extension', spawn: args => {
        argv = args;
        return {wait_check_async: async () => true, force_exit: () => {}};
    }});
    await discovery.run('codex', {localOutput: '/private/providers.local.json'});
    assertEqual(argv, ['python3', '-I', '/extension/tools/import-client-ids.py',
        '--local-only', '--output', '/private/providers.local.json', 'codex']);
    await discovery.run('codex', {localOutput: '/private/providers.local.json', publicOnly: true});
    assertEqual(argv, ['python3', '-I', '/extension/tools/import-client-ids.py',
        '--public-only', '--output', '/private/providers.local.json', 'codex']);
});
