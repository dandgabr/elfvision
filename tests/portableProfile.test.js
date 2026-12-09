import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {openPortableProfile, captureLegacyProfile, sharedAppearanceChoice} from '../lib/services/portableProfile.js';
import {applyConfiguration, readConfiguration} from '../lib/services/configuration.js';
import {assertEqual, assertTrue, test, tmpDir} from './harness.js';

test('portable profile: migration is atomic, idempotent and retains consent', async () => {
    const directory = tmpDir();
    const schemaDir = GLib.build_filenamev([GLib.get_current_dir(), 'schemas']);
    const schema = Gio.SettingsSchemaSource.new_from_directory(schemaDir, null, false)
        .lookup('org.gnome.shell.extensions.gnome-ai-quota', false);
    const settings = new Gio.Settings({settings_schema: schema, backend: Gio.memory_settings_backend_new()});
    const account = {id: 'codex', providerId: 'codex', label: 'Work', username: ''};
    settings.set_string('connectors', JSON.stringify({version: 1, connectors: [account]}));
    settings.set_strv('untracked-providers', ['codex']);
    settings.set_strv('terms-acknowledged', ['codex']);
    settings.set_string('color-scheme', 'dark');
    const profile = openPortableProfile(directory);
    assertEqual(await profile.load(), null);
    const lock = await profile.acquire();
    try {
        const imported = await profile.initialize(captureLegacyProfile(settings));
        assertEqual(imported.connectors, [account]);
        assertEqual(imported.paused, ['codex']);
        assertEqual(imported.terms, ['codex']);
        assertEqual(imported.migration, 'gnome');
        assertEqual((await readConfiguration(profile)).appearanceConfigured, ['colorScheme', 'clockFormat']);
        assertEqual(imported.appearance, {colorScheme: 'dark', clockFormat: 'system'});
        assertEqual(await profile.initialize(captureLegacyProfile(settings)), imported);
        assertEqual(await openPortableProfile(directory).load(), imported);
    } finally {
        lock.close(null);
    }
});

test('portable profile: absent appearance stays local until explicitly shared', async () => {
    const directory = tmpDir();
    const file = Gio.File.new_for_path(`${directory}/profile.json`);
    file.replace_contents(JSON.stringify({version: 1, id: '00000000-0000-4000-8000-000000000000',
        revision: 3, migration: 'gnome', connectors: [], paused: [], terms: [], order: [],
        demo: {connectors: [], connected: [], order: [], scenario: 'steady'}}),
    null, false, Gio.FileCreateFlags.PRIVATE, null);
    const profile = openPortableProfile(directory);
    assertEqual((await profile.load()).appearance, {});
    const initial = await readConfiguration(profile);
    assertEqual(initial.appearance, {colorScheme: 'system', clockFormat: 'system'});
    assertEqual(initial.appearanceConfigured, []);
    assertEqual(sharedAppearanceChoice(initial, 'clockFormat'), undefined);
    await applyConfiguration(profile, {revision: 3, action: 'alerts', value: {terminalAlerts: false}},
        {ensureLegacyInactive: async () => {}});
    assertEqual((await profile.load()).appearance, {});
    const edited = await applyConfiguration(profile, {revision: 4, action: 'appearance', value: {clockFormat: 'system'}},
        {ensureLegacyInactive: async () => {}});
    assertEqual(edited.appearanceConfigured, ['clockFormat']);
    assertEqual(sharedAppearanceChoice(edited, 'clockFormat'), 'system');
    assertEqual(sharedAppearanceChoice(edited, 'colorScheme'), undefined);
    assertEqual((await profile.load()).appearance, {clockFormat: 'system'});
});

test('portable profile: automatic startup can be disabled while a legacy collector is active', async () => {
    const profile = openPortableProfile(tmpDir());
    const lease = await profile.acquire();
    let revision;
    try {
        ({revision} = await profile.initialize());
    } finally {
        lease.close();
    }
    const edited = await applyConfiguration(profile, {revision, action: 'auto-start-live', value: false},
        {ensureLegacyInactive: async () => { throw new Error('legacy collector is active'); }});
    assertEqual(edited.autoStartLive, false);
    assertEqual((await profile.load()).autoStartLive, false);
});

test('portable profile: legacy panel discovery returns only identity and display labels', async () => {
    const directory = tmpDir();
    const id = '00000000-0000-4000-8000-000000000000';
    const file = Gio.File.new_for_path(`${directory}/profile.json`);
    file.replace_contents(JSON.stringify({version: 1, id, revision: 3, migration: 'gnome',
        connectors: [{id: 'codex', providerId: 'codex', label: 'Work', username: 'local-only'}],
        paused: [], terms: [], order: [], appearance: {clockFormat: '24h'},
        bindings: {codex: {backend: 'secret-service', collection: '/vault', item: '/vault/key',
            busId: '0123456789abcdef0123456789abcdef', owner: ':1.4'}},
        demo: {connectors: [], connected: [], order: [], scenario: 'steady'}}),
    null, false, Gio.FileCreateFlags.PRIVATE, null);
    const profile = openPortableProfile(directory);
    assertEqual(await profile.loadPanelMetadata(), {id, connectors: [{id: 'codex', label: 'Work'}]});
});

test('portable profile: retired providers stay hidden while edits preserve their saved rows and bindings', async () => {
    const directory = tmpDir();
    const id = '00000000-0000-4000-8000-000000000000';
    const file = Gio.File.new_for_path(`${directory}/profile.json`);
    const connectors = ['codex', 'cursor', 'openrouter'].map(providerId => ({id: providerId, providerId, label: '', username: ''}));
    const binding = {backend: 'secret-service', collection: '/vault', item: '/vault/key',
        busId: '0123456789abcdef0123456789abcdef', owner: ':1.4'};
    file.replace_contents(JSON.stringify({version: 1, id, revision: 3, migration: 'gnome',
        connectors, paused: ['cursor'], terms: [], order: ['openrouter', 'codex'],
        bindings: {cursor: binding},
        demo: {connectors, connected: ['openrouter', 'codex'], order: ['cursor'], scenario: 'steady'}}),
    null, false, Gio.FileCreateFlags.PRIVATE, null);

    const profile = openPortableProfile(directory);
    const config = await profile.load();
    assertEqual(config.connectors.map(entry => entry.id), ['codex']);
    assertEqual(config.demo.connectors.map(entry => entry.id), ['codex']);
    assertEqual(config.demo.connected, ['codex']);
    assertEqual((await profile.loadPanelMetadata()).connectors, [{id: 'codex', label: ''}]);
    assertTrue(!Object.hasOwn(config.bindings, 'cursor'));
    await applyConfiguration(profile, {revision: 3, action: 'rename', connector: 'codex', label: 'Work'},
        {ensureLegacyInactive: async () => {}});
    const raw = JSON.parse(new TextDecoder().decode(file.load_contents(null)[1]));
    assertEqual(raw.connectors.filter(entry => entry.id !== 'codex'), connectors.slice(1));
    assertEqual(raw.bindings.cursor, binding);
    assertTrue(raw.paused.includes('cursor') && raw.order.includes('openrouter'));
    assertTrue(raw.demo.connected.includes('openrouter') && raw.demo.order.includes('cursor'));
});

test('portable profile: 32 retired accounts do not consume active connector capacity', async () => {
    const directory = tmpDir();
    const file = Gio.File.new_for_path(`${directory}/profile.json`);
    const retired = Array.from({length: 32}, (_, index) => ({
        id: `cursor--12345678-1234-4234-8234-${index.toString().padStart(12, '0')}`,
        providerId: 'cursor', label: '', username: '',
    }));
    file.replace_contents(JSON.stringify({version: 1, id: '00000000-0000-4000-8000-000000000000',
        revision: 3, migration: 'new', connectors: retired, paused: [], terms: [], order: [],
        demo: {configured: true, connectors: [], connected: [], order: [], scenario: 'steady'}}),
    null, false, Gio.FileCreateFlags.PRIVATE, null);
    const profile = openPortableProfile(directory);
    assertEqual((await profile.load()).connectors, []);
    const configuration = await applyConfiguration(profile, {revision: 3, action: 'add', provider: 'codex'},
        {ensureLegacyInactive: async () => {}});
    assertEqual(configuration.connectors.map(entry => entry.providerId), ['codex']);
    const saved = JSON.parse(new TextDecoder().decode(file.load_contents(null)[1]));
    assertEqual(saved.connectors.slice(1), retired);
});

test('portable alert settings use the profile lock and preserve unrelated rules', async () => {
    const directory = tmpDir();
    const profile = openPortableProfile(directory);
    const {editPortableAlerts} = await import('../lib/services/portableAccounts.js');
    const lock = await profile.acquire();
    await profile.initialize();
    const options = {profile: openPortableProfile(directory), ensureLegacyInactive: async () => {}};
    try {
        assertEqual(await editPortableAlerts('week 90 75', options).catch(error => error.code), 'busy');
    } finally {
        lock.close(null);
    }
    await editPortableAlerts('week 90 75', options);
    assertEqual(await editPortableAlerts('week 70 75', options).catch(error => error.code), 'invalid_input');
    await editPortableAlerts('connection off', options);
    const config = await profile.load();
    assertEqual(config.alertRules.thresholds.week, {enabled: true, percent: 90, warningEnabled: true, warningPercent: 75});
    assertEqual(config.alertRules.connection, false);
});

test('portable profile: untouched old Demo receives fixtures and an explicit empty Demo stays empty', async () => {
    const directory = tmpDir();
    const data = {version: 1, id: '00000000-0000-4000-8000-000000000000', revision: 3, migration: 'new',
        connectors: [], paused: [], terms: [], order: [],
        demo: {connectors: [], connected: [], order: [], scenario: 'drift'}};
    const file = Gio.File.new_for_path(`${directory}/profile.json`);
    file.replace_contents(JSON.stringify(data), null, false, Gio.FileCreateFlags.PRIVATE, null);
    const profile = openPortableProfile(directory);
    const old = await profile.load();
    assertTrue(old.demo.connected.includes('codex'));
    assertEqual(old.demo.scenario, 'drift');

    const lock = await profile.acquire();
    try {
        await profile.update(config => ({...config, demo: {...config.demo, connectors: [], connected: []}}));
        assertEqual((await profile.load()).demo.connectors, []);
    } finally {
        lock.close();
    }
});
