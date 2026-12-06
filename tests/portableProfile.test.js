import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {openPortableProfile, captureLegacyProfile} from '../lib/services/portableProfile.js';
import {assertEqual, test, tmpDir} from './harness.js';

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
    const profile = openPortableProfile(directory);
    assertEqual(await profile.load(), null);
    const lock = await profile.acquire();
    try {
        const imported = await profile.initialize(captureLegacyProfile(settings));
        assertEqual(imported.connectors, [account]);
        assertEqual(imported.paused, ['codex']);
        assertEqual(imported.terms, ['codex']);
        assertEqual(imported.migration, 'gnome');
        assertEqual(await profile.initialize(captureLegacyProfile(settings)), imported);
        assertEqual(await openPortableProfile(directory).load(), imported);
    } finally {
        lock.close(null);
    }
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
