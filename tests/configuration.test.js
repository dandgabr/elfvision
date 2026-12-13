import {openPortableProfile} from '../lib/services/portableProfile.js';
import {assertEqual, assertTrue, test, tmpDir} from './harness.js';

const context = {ensureLegacyInactive: async () => {}};

test('configuration applies a revisioned edit and rejects concurrent stale edits', async () => {
    const {applyConfiguration, readConfiguration} = await import('../lib/services/configuration.js');
    const profile = openPortableProfile(tmpDir());
    const empty = await readConfiguration(profile, 'demo');
    assertEqual([empty.profile, empty.revision, empty.mode], [null, 0, 'demo']);
    const created = await applyConfiguration(profile, {revision: 0, action: 'create'}, context);
    const added = await applyConfiguration(profile, {revision: 1, action: 'add', provider: 'codex', label: 'Work'}, context);
    const [connector] = added.connectors;
    assertEqual([created.revision, added.revision, connector.label], [1, 2, 'Work']);
    const edited = await applyConfiguration(profile, {revision: 2, action: 'appearance', value: {clockFormat: '24h'}}, context);
    assertEqual(edited.appearance, {colorScheme: 'system', clockFormat: '24h'});
    assertEqual(await applyConfiguration(profile, {revision: 2, action: 'rename', connector: connector.id, label: 'Stale'}, context)
        .catch(error => error.code), 'stale_revision');
    const stored = await readConfiguration(profile);
    assertEqual([stored.revision, stored.connectors[0].label], [3, 'Work']);
});

test('configuration validates alert and demo edits as a unit', async () => {
    const {applyConfiguration, readConfiguration} = await import('../lib/services/configuration.js');
    const profile = openPortableProfile(tmpDir());
    await applyConfiguration(profile, {revision: 0, action: 'create'}, context);
    const added = await applyConfiguration(profile, {revision: 1, action: 'add', provider: 'codex', mode: 'demo'}, context);
    const connector = added.demo.connectors.find(entry => entry.id.startsWith('codex--'));
    assertEqual(added.connectors, []);
    const configured = await applyConfiguration(profile, {revision: 2, action: 'demo',
        value: {scenario: 'flaky', connected: [connector.id]}}, context);
    assertEqual(configured.demo.connected, [connector.id]);
    const alertRules = {thresholds: {week: {warningEnabled: true, warningPercent: 80, percent: 90}}};
    const updated = await applyConfiguration(profile, {revision: 3, action: 'alerts', value: {alertRules}}, context);
    assertEqual(updated.alertRules.thresholds.week, {enabled: true, percent: 90, warningEnabled: true, warningPercent: 80});
    alertRules.thresholds.week.percent = 70;
    assertEqual(await applyConfiguration(profile, {revision: 4, action: 'alerts', value: {alertRules, terminalAlerts: false}}, context)
        .catch(error => error.code), 'invalid_input');
    assertEqual((await readConfiguration(profile)).terminalAlerts, true);
});

test('configuration key operation rejects stale and cancelled input before opening the vault', async () => {
    const {applyConfiguration, runConfigurationOperation} = await import('../lib/services/configuration.js');
    const profile = openPortableProfile(tmpDir());
    await applyConfiguration(profile, {revision: 0, action: 'create'}, context);
    const initial = await applyConfiguration(profile, {revision: 1, action: 'add', provider: 'command-code'}, context);
    const connector = initial.connectors[0].id;
    let opened = false;
    const openStore = async () => { opened = true; throw new Error('unexpected vault access'); };
    assertEqual(await runConfigurationOperation(profile, {revision: 2, action: 'key', connector},
        {...context, openStore, async readInput() {
            await applyConfiguration(profile, {revision: 2, action: 'rename', connector, label: 'New'}, context);
            return 'unused';
        }}).catch(error => error.code), 'stale_revision');
    assertEqual(await runConfigurationOperation(profile, {revision: 3, action: 'key', connector},
        {...context, openStore, cancellable: {is_cancelled: () => true}, readInput: async () => 'unused'})
        .catch(error => error.code), 'cancelled');
    assertTrue(!opened);
});

test('configuration OAuth client input stays in the private local file', async () => {
    const {runConfigurationOperation, applyConfiguration} = await import('../lib/services/configuration.js');
    const {readLocalConfig} = await import('../lib/services/localConfig.js');
    const directory = tmpDir();
    const profile = openPortableProfile(directory);
    await applyConfiguration(profile, {revision: 0, action: 'create'}, context);
    const localPath = `${directory}/providers.local.json`;
    const secret = 'synthetic-secret-fixture';
    const updated = await runConfigurationOperation(profile, {revision: 1, action: 'oauth-client', provider: 'codex'},
        {...context, localPath, readInput: async () => JSON.stringify({clientId: 'fixture-client', clientSecret: secret})});
    assertEqual(updated.revision, 2);
    assertTrue(!JSON.stringify(updated).includes(secret));
    assertEqual(readLocalConfig(localPath).providers.codex.clientSecret, secret);
    assertEqual(await runConfigurationOperation(profile, {revision: 2, action: 'oauth-client', provider: 'codex'},
        {...context, localPath, readInput: async () => '{"clientId":"broken","redirectPort":5}'})
        .catch(error => error.code), 'invalid_input');
    await runConfigurationOperation(profile, {revision: 2, action: 'oauth-client', provider: 'codex'},
        {...context, localPath, readInput: async () => JSON.stringify({clientId: 'fixture-client', clientSecret: null})});
    assertEqual(readLocalConfig(localPath).providers.codex, {clientId: 'fixture-client'});
});

test('configuration imports a tool OAuth client without returning its values', async () => {
    const {runConfigurationOperation, applyConfiguration} = await import('../lib/services/configuration.js');
    const {writeOAuthClient} = await import('../lib/services/guiOAuth.js');
    const directory = tmpDir();
    const localPath = `${directory}/providers.local.json`;
    const profile = openPortableProfile(directory);
    await applyConfiguration(profile, {revision: 0, action: 'create'}, context);
    const added = await applyConfiguration(profile, {revision: 1, action: 'add', provider: 'antigravity'}, context);
    const request = {revision: 2, action: 'oauth-client-import', connector: added.connectors[0].id};
    const synthetic = {clientId: 'fixture-harness-client', clientSecret: 'fixture-harness-secret'};
    const imported = await runConfigurationOperation(profile, request, {
        ...context, async discoverOAuthClient(provider) {
            assertEqual(provider, 'antigravity');
            return synthetic;
        },
        async writeOAuthClient(provider, input) {
            assertEqual(provider, 'antigravity');
            assertEqual(JSON.parse(input), synthetic);
        },
    });
    assertEqual(imported.revision, 3);
    assertTrue(!JSON.stringify(imported).includes('fixture-harness'));
    assertEqual(imported.configuration.connectors[0].credentialMode, 'extension');
    assertEqual(await runConfigurationOperation(profile, {...request, revision: 3},
        {...context, localPath, discoverOAuthClient: async () => null}).catch(error => error.code), 'oauth_client_not_found');
    await writeOAuthClient('antigravity', JSON.stringify(synthetic), {localPath});
    const saved = await runConfigurationOperation(profile, {...request, revision: 3},
        {...context, localPath, discoverOAuthClient: async () => null});
    assertEqual(saved, {result: 'oauth-client-existing', revision: 3});
    assertEqual((await profile.load()).revision, 3);
});

test('configuration vault binding reports a missing Elfvision credential without changing the account', async () => {
    const {runConfigurationOperation, applyConfiguration} = await import('../lib/services/configuration.js');
    const profile = openPortableProfile(tmpDir());
    await applyConfiguration(profile, {revision: 0, action: 'create'}, context);
    const added = await applyConfiguration(profile, {revision: 1, action: 'add', provider: 'codex'}, context);
    const connector = added.connectors[0].id;
    const collection = '/org/freedesktop/secrets/collection/fixture';
    const gateFactory = () => ({ready: async () => {}, capture: async () => ({}),
        withCredentialWrite: (_provider, _ticket, work) => work(), close: async () => {}});
    const openStore = async () => ({
        async bind(_address, selected) {
            assertEqual(selected, collection);
            throw Object.assign(new Error('missing test entry'), {code: 'credential_missing'});
        },
    });
    const request = {revision: 2, action: 'bind', connector, collection};
    assertEqual(await runConfigurationOperation(profile, request, {...context, openStore, gateFactory})
        .catch(error => error.code), 'credential_missing');
    assertEqual((await profile.load()).bindings, {});
    assertEqual((await profile.load()).revision, 2);
});

test('configuration Codex public fallback preserves an existing client and reports the source', async () => {
    const {runConfigurationOperation, applyConfiguration} = await import('../lib/services/configuration.js');
    const {writeOAuthClient} = await import('../lib/services/guiOAuth.js');
    const directory = tmpDir();
    const localPath = `${directory}/providers.local.json`;
    const profile = openPortableProfile(directory);
    await applyConfiguration(profile, {revision: 0, action: 'create'}, context);
    const added = await applyConfiguration(profile, {revision: 1, action: 'add', provider: 'codex'}, context);
    const request = {revision: 2, action: 'oauth-client-import', connector: added.connectors[0].id};
    const searches = [];
    const discoverOAuthClient = async (_id, {publicOnly}) => {
        searches.push(publicOnly === true);
        return publicOnly ? {clientId: 'public-fixture'} : null;
    };
    const result = await runConfigurationOperation(profile, request, {...context, localPath, discoverOAuthClient});
    assertEqual(result.result, 'oauth-client-public');
    assertEqual(searches.splice(0), [false, true]);
    const reused = await runConfigurationOperation(profile, {...request, revision: result.revision},
        {...context, localPath, discoverOAuthClient});
    assertEqual(reused.result, 'oauth-client-existing');
    assertEqual(searches, [false]);
    assertEqual(await writeOAuthClient('codex', 'other-client', {localPath, preserveExisting: true}), false);
});

test('configuration OAuth can finish by manual code and disposes sign-in resources', async () => {
    const {guiLogin} = await import('../lib/services/guiOAuth.js');
    const {providerMeta} = await import('../lib/core/providerRegistry.js');
    const meta = providerMeta('codex');
    const tokens = {access: 'synthetic-access-token'};
    let finish;
    let disposed = false;
    let stopped = false;
    let authorized;
    const result = await guiLogin(meta, {
        readConfig: async () => ({clientId: 'fixture-client'}),
        makeHttp: () => ({dispose() { disposed = true; }}),
        startOAuth: () => ({authUrl: 'https://auth.openai.com/oauth/authorize', cancel() { stopped = true; },
            submit(code) { assertEqual(code, 'synthetic-code'); finish(tokens); },
            done: new Promise(resolve => { finish = resolve; })}),
        authorize: async url => { authorized = url; },
        readInput: async kind => { assertEqual(kind, 'oauth-code'); return 'synthetic-code'; },
    });
    assertEqual(result, tokens);
    assertEqual(authorized, 'https://auth.openai.com/oauth/authorize');
    assertTrue(disposed && stopped);
});

test('configuration removes the managed binding of a harness connector and preserves borrowed credentials', async () => {
    const {applyConfiguration, readConfiguration, runConfigurationOperation} = await import('../lib/services/configuration.js');
    const profile = openPortableProfile(tmpDir());
    const item = '/org/freedesktop/secrets/collection/primary/1';
    const binding = {backend: 'secret-service', collection: '/org/freedesktop/secrets/collection/primary',
        item, busId: 'a'.repeat(32), owner: ':1.8'};
    const lease = await profile.acquire();
    try {
        await profile.initialize();
        await profile.update(config => ({...config, connectors: [{id: 'codex', providerId: 'codex', label: '', username: ''}],
            bindings: {codex: binding}}));
    } finally {
        lease.close();
    }
    await runConfigurationOperation(profile, {revision: 2, action: 'harness', connector: 'codex',
        confirm: true, acceptTerms: true}, context);
    assertEqual((await readConfiguration(profile)).connectors[0].credentialState, 'borrowed');
    let removed;
    await runConfigurationOperation(profile, {revision: 3, action: 'remove', connector: 'codex', confirm: true}, {
        ...context, gateFactory: () => ({ready() {}, capture() {}, close() {},
            withCredentialWrite(_provider, _ticket, work) { return work(); }}),
        openStore: async () => ({remove(_address, ref) { removed = ref.item; }}),
    });
    assertEqual(removed, item);
    assertEqual((await readConfiguration(profile)).connectors, []);
    const fixture = await applyConfiguration(profile, {revision: 4, action: 'add', mode: 'demo', provider: 'codex'}, context);
    await runConfigurationOperation(profile, {revision: 5, mode: 'demo', action: 'remove',
        connector: fixture.demo.connectors.at(-1).id, confirm: true},
    {...context, openStore: async () => { throw new Error('demo accessed vault'); }});
    assertEqual((await readConfiguration(profile)).demo.connectors,
        fixture.demo.connectors.slice(0, -1));
    await runConfigurationOperation(profile, {revision: 6, mode: 'demo', action: 'remove-all', confirm: true},
        {...context, openStore: async () => { throw new Error('demo accessed vault'); }});
    assertEqual((await readConfiguration(profile)).demo.connectors, []);
});

test('live runtime reloads metadata and replaces only the requested provider', async () => {
    const {openLiveRuntime} = await import('../lib/services/liveRuntime.js');
    const profile = openPortableProfile(tmpDir());
    const lease = await profile.acquire();
    try {
        await profile.initialize();
        await profile.update(config => ({...config, connectors: ['codex', 'claude'].map(id =>
            ({id, providerId: id, label: id, username: '', credentialMode: 'harness'}))}));
    } finally {
        lease.close();
    }
    let gates = 0;
    const runtime = await openLiveRuntime({profile, ensureLegacyInactive: context.ensureLegacyInactive,
        gateFactory: () => { gates++; return {ready() {}, capture() {}, close() {}}; },
        providerFactory: id => ({id})});
    try {
        const codex = runtime.providers.find(provider => provider.id === 'codex');
        await profile.update(config => ({...config, order: ['claude'], connectors: config.connectors.map(connector =>
            connector.id === 'codex' ? {...connector, label: 'Work'} : connector)}));
        const presentation = await runtime.reconfigure();
        assertEqual(presentation.providers, []);
        assertEqual(presentation.connectors.map(row => row.label), ['claude', 'Work']);
        const replacement = await runtime.reconfigure(['codex']);
        assertEqual(replacement.providers.map(provider => provider.id), ['codex']);
        assertTrue(replacement.providers[0] !== codex);
        assertEqual(gates, 1);
    } finally {
        await runtime.close();
    }
});

test('configuration authorization cannot restore credentials after a concurrent disconnect', async () => {
    const {applyConfiguration, runConfigurationOperation} = await import('../lib/services/configuration.js');
    const profile = openPortableProfile(tmpDir());
    await applyConfiguration(profile, {revision: 0, action: 'create'}, context);
    const config = await applyConfiguration(profile, {revision: 1, action: 'add', provider: 'codex'}, context);
    const [{id: connector}] = config.connectors;
    let epoch = 1;
    const gate = {ready() {}, capture: () => ({epoch}), close() {},
        withCredentialWrite(_provider, ticket, write) {
            if (ticket.epoch !== epoch)
                throw Object.assign(new Error('stale'), {code: 'stale'});
            return write();
        }};
    const result = await runConfigurationOperation(profile, {revision: 2, action: 'connect', connector, acceptTerms: true}, {
        ...context, getCredentialGate: () => gate, gateFactory: () => gate, closeGate: false,
        login: async () => { epoch++; return {access: 'fixture-access', refresh: 'fixture-refresh'}; },
        openStore: async () => ({create() { throw new Error('stale authorization reached credential storage'); }}),
    }).catch(error => error.code);
    assertEqual(result, 'stale');
});

test('configuration requires server-side confirmation before vault metadata recovery', async () => {
    const {applyConfiguration, runConfigurationOperation} = await import('../lib/services/configuration.js');
    const profile = openPortableProfile(tmpDir());
    await applyConfiguration(profile, {revision: 0, action: 'create'}, context);
    let enumerations = 0;
    const options = {...context, enumerate: async () => { enumerations++; return []; }};
    const request = {revision: 1, action: 'recover'};
    assertEqual(await runConfigurationOperation(profile, request, options).catch(error => error.code), 'confirmation_required');
    assertEqual(enumerations, 0);
    await runConfigurationOperation(profile, {...request, confirm: true}, options);
    assertEqual(enumerations, 1);
});

test('configuration guards shared rules independently of Demo scope', async () => {
    const {applyConfiguration} = await import('../lib/services/configuration.js');
    const profile = openPortableProfile(tmpDir());
    await applyConfiguration(profile, {revision: 0, action: 'create'}, context);
    const guarded = {...context, ensureLegacyInactive: async () => {
        throw Object.assign(new Error('legacy_active'), {code: 'legacy_active'});
    }};
    const demo = await applyConfiguration(profile, {revision: 1, action: 'demo', value: {scenario: 'drift'}}, guarded);
    assertEqual(demo.demo.scenario, 'drift');
    assertEqual(await applyConfiguration(profile, {revision: 2, mode: 'demo', action: 'alerts',
        value: {terminalAlerts: false}}, guarded).catch(error => error.code), 'legacy_active');
});

test('configuration reconnects a safely confirmed missing bound key without replacing an occupied item', async () => {
    const {applyConfiguration, runConfigurationOperation} = await import('../lib/services/configuration.js');
    const profile = openPortableProfile(tmpDir());
    await applyConfiguration(profile, {revision: 0, action: 'create'}, context);
    const created = await applyConfiguration(profile, {revision: 1, action: 'add', provider: 'command-code'}, context);
    const [{id: connector}] = created.connectors;
    const collection = '/org/freedesktop/secrets/collection/test';
    const oldBinding = {backend: 'secret-service', collection,
        item: `${collection}/1`, busId: 'a'.repeat(32), owner: ':1.9'};
    const newBinding = {...oldBinding, item: `${collection}/2`};
    const lease = await profile.acquire();
    try {
        await profile.update(config => ({...config, bindings: {[connector]: oldBinding}}));
    } finally {
        lease.close();
    }

    const request = {revision: 3, action: 'key', connector};
    const operation = (read, create) => runConfigurationOperation(profile, request, {
        ...context, readInput: async () => 'synthetic-test-key',
        openStore: async () => ({read, create}),
        gateFactory: () => ({ready() {}, capture() {}, close() {},
            withCredentialWrite(_provider, _ticket, write) { return write(); }}),
    });
    let attempts = 0;
    assertEqual(await operation(
        () => { throw Object.assign(new Error('binding_changed'), {code: 'binding_changed'}); },
        () => { attempts++; }).catch(error => error.code), 'binding_changed');
    assertEqual(attempts, 0);
    assertEqual(await operation(() => null, () => {
        throw Object.assign(new Error('occupied'), {code: 'occupied'});
    }).catch(error => error.code), 'occupied');
    assertEqual((await profile.load()).bindings[connector], oldBinding);
    const result = await operation((_address, reference) => {
        assertEqual(reference, oldBinding);
        return null;
    }, (_address, _input, _label, target) => {
        assertEqual(target, collection);
        return {reference: newBinding};
    });
    assertEqual(result.revision, 4);
    assertEqual((await profile.load()).bindings[connector], newBinding);
});

test('configuration saves and clears only the selected OpenAI connector project', async () => {
    const {applyConfiguration} = await import('../lib/services/configuration.js');
    const profile = openPortableProfile(tmpDir());
    await applyConfiguration(profile, {revision: 0, action: 'create'}, context);
    const added = await applyConfiguration(profile, {revision: 1, action: 'add', provider: 'openai-api'}, context);
    const connector = added.connectors[0].id;
    const duplicate = await applyConfiguration(profile, {revision: 2, action: 'add', provider: 'openai-api'}, context);
    const edit = (revision, value) => applyConfiguration(profile, {revision, action: 'project', connector, value}, context);
    assertEqual(await edit(duplicate.revision, 'proj_../wrong').catch(error => error.code), 'invalid_input');
    const saved = await edit(duplicate.revision, 'proj_example');
    assertEqual(saved.connectors.map(row => row.projectId ?? ''), ['proj_example', '']);
    assertEqual((await edit(saved.revision, '')).connectors.map(row => row.projectId ?? ''), ['', '']);
});

test('configuration creates a Google AI Studio connector and validates its project number', async () => {
    const {applyConfiguration} = await import('../lib/services/configuration.js');
    const profile = openPortableProfile(tmpDir());
    await applyConfiguration(profile, {revision: 0, action: 'create'}, context);
    const added = await applyConfiguration(profile, {revision: 1, action: 'add', provider: 'gemini-api'}, context);
    const connector = added.connectors[0].id;
    const edit = value => applyConfiguration(profile, {revision: 2, action: 'project', connector, value}, context);
    assertEqual(await edit('my-project').catch(error => error.code), 'invalid_input');
    assertEqual((await edit('123456789012')).connectors[0].projectId, '123456789012');
});

test('Google AI Studio setup resumes by project and reuses a saved Desktop app client', async () => {
    const {applyConfiguration, readConfiguration} = await import('../lib/services/configuration.js');
    const {writeOAuthClient} = await import('../lib/services/guiOAuth.js');
    const {readLocalConfigAsync} = await import('../lib/services/localConfig.js');
    const profile = openPortableProfile(tmpDir());
    const localPath = tmpDir() + '/providers.local.json';
    const read = () => readConfiguration(profile, null, {readOAuth: () => readLocalConfigAsync(localPath)});
    await applyConfiguration(profile, {revision: 0, action: 'create'}, context);
    const add = (revision, value) => applyConfiguration(profile, {revision, action: 'add', provider: 'gemini-api', value}, context);
    const first = await add(1, '123456789012');
    const second = await add(first.revision, '123456789012');
    assertEqual(second.connectors.map(row => row.id), first.connectors.map(row => row.id));
    assertEqual((await read()).connectors[0].geminiSetup, 'client');
    await writeOAuthClient('gemini-api', JSON.stringify({installed: {client_id: 'synthetic-client',
        client_secret: 'synthetic-secret', token_uri: 'https://example.invalid/token'}}), {localPath});
    const configured = await read();
    assertEqual(configured.connectors[0].geminiSetup, 'login');
    assertTrue(!JSON.stringify(configured).includes('synthetic-secret'));
    assertTrue(!JSON.stringify(configured).includes('synthetic-client'));
});
