// Structural rules of the code base (docs/adr/0009): which side may import what,
// and the shape of the provider registry.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {assertEqual, assertTrue, test, tmpDir} from './harness.js';
import {PROVIDERS, LIVE_PROVIDER_IDS, availableDemoProviders, providerMeta} from '../lib/providers/registry.js';

const root = GLib.path_get_dirname(GLib.path_get_dirname(import.meta.url.replace('file://', '')));
const decoder = new TextDecoder();

function sources(directory) {
    const found = [];
    const walk = relative => {
        const enumerator = Gio.File.new_for_path(`${root}/${relative}`)
            .enumerate_children('standard::name,standard::type', Gio.FileQueryInfoFlags.NONE, null);
        for (let info = enumerator.next_file(null); info !== null; info = enumerator.next_file(null)) {
            const path = `${relative}/${info.get_name()}`;
            if (info.get_file_type() === Gio.FileType.DIRECTORY)
                walk(path);
            else if (path.endsWith('.js'))
                found.push(path);
        }
    };
    walk(directory);
    return found;
}

const text = path => decoder.decode(GLib.file_get_contents(`${root}/${path}`)[1]);
const imports = path => [...text(path).matchAll(/^import .*? from '([^']+)'|^import '([^']+)'/gm)].map(m => m[1] ?? m[2]);
const offenders = (paths, banned) =>
    paths.flatMap(path => imports(path).filter(spec => banned.some(b => spec.startsWith(b))).map(spec => `${path}: ${spec}`));

const SHELL_SIDE = ['gi://St', 'gi://Shell', 'gi://Clutter', 'gi://Meta', 'resource:///org/gnome/shell'];
const PREFS_SIDE = ['gi://Adw', 'gi://Gtk', 'gi://Gdk'];

test('structure: the pure core and the registry import no gi:// module', () => {
    const pure = [...sources('lib/core'), 'lib/providers/registry.js', 'lib/oauth/pkce.js', 'lib/oauth/callback.js', 'lib/oauth/protocol.js', 'lib/oauth/secret.js', 'lib/oauth/tokenManager.js'];
    assertEqual(offenders(pure, ['gi://']), []);
});

test('structure: the core depends on nothing outside the core', () => {
    const outside = sources('lib/core').flatMap(path =>
        imports(path).filter(spec => spec.startsWith('.') && !spec.startsWith('./')).map(spec => `${path}: ${spec}`));
    assertEqual(outside, []);
});

test('structure: shell toolkit modules stay on the shell side', () => {
    const outside = [...sources('lib'), 'prefs.js'].filter(path =>
        !path.startsWith('lib/ui/') && path !== 'lib/services/themeManager.js');
    assertEqual(offenders(outside, SHELL_SIDE), []);
});

test('structure: GTK and Adwaita stay in the preferences window', () => {
    const outside = [...sources('lib'), 'extension.js'].filter(path => !path.startsWith('lib/prefs/'));
    assertEqual(offenders(outside, PREFS_SIDE), []);
});

test('structure: the system bus is reached from the services only', () => {
    const outside = [...sources('lib'), 'extension.js', 'prefs.js'].filter(path => !path.startsWith('lib/services/'));
    assertEqual(outside.filter(path => /\bGio\.DBus\b|\bDBusProxy\b/.test(text(path))), []);
});

test('registry: ordered, unique, and only complete providers are available', () => {
    assertEqual(PROVIDERS.map(p => p.id), ['command-code', 'codex', 'claude', 'antigravity', 'openai-api', 'anthropic-api', 'cursor', 'openrouter']);
    assertEqual(new Set(PROVIDERS.map(p => p.id)).size, PROVIDERS.length);
    assertEqual(LIVE_PROVIDER_IDS, ['command-code', 'codex', 'claude', 'antigravity', 'openai-api', 'anthropic-api', 'cursor', 'openrouter']);
    for (const meta of PROVIDERS) {
        assertTrue(['api-key', 'oauth-pkce'].includes(meta.auth), meta.id);
        assertTrue(GLib.file_test(`${root}/icons/${meta.id}-symbolic.svg`, GLib.FileTest.IS_REGULAR), `${meta.id} has a packaged provider icon`);
        const svg = text(`icons/${meta.id}-symbolic.svg`);
        assertTrue(/viewBox="0 0 16 16"/.test(svg), `${meta.id} icon is 16x16`);
        assertTrue(!/<(rect|circle|image|linearGradient|radialGradient)\b|\bstroke=|\bstyle=|\btransform=|opacity/.test(svg), `${meta.id} icon has no background or extra paint`);
        assertTrue(meta.apiHosts.every(host => /^[a-z0-9.-]+$/.test(host)), `${meta.id} hosts`);
    }
    assertEqual([providerMeta('claude').terms, providerMeta('antigravity').terms], ['terms', 'strong']);
    assertEqual(providerMeta('command-code').terms, null);
    assertEqual(providerMeta('nope'), undefined);
    assertEqual(availableDemoProviders().map(meta => meta.id), LIVE_PROVIDER_IDS);
    assertEqual(providerMeta('example-credits'), undefined);
    assertEqual(PROVIDERS.filter(meta => meta.quotaSupport === 'unavailable').map(meta => [meta.id, meta.apiHosts]), []);
});

// ---- secrets stay out of the repository (docs/adr/0003, 0009)

const git = (...args) => {
    const [, stdout] = GLib.spawn_sync(root, ['git', ...args], null, GLib.SpawnFlags.SEARCH_PATH, null);
    return decoder.decode(stdout ?? new Uint8Array());
};

test('secrets: no tracked file holds a token whose hash is on the known-ids list', () => {
    const known = new Set(text('tests/known-ids.sha256').split('\n').map(line => line.trim().toLowerCase()).filter(line => /^[0-9a-f]{64}$/.test(line)));
    if (known.size === 0)
        return;
    for (const file of git('ls-files', '-z').split('\0').filter(Boolean)) {
        if (/\.(png|svg|mo|gresource|compiled)$/.test(file))
            continue;
        // Every run of letters and digits that could be an id, wherever it sits: after a dot, in a path, in a URL.
        for (const word of new Set((text(file).match(/[A-Za-z0-9_-]{20,}/g) ?? []))) {
            const checksum = new GLib.Checksum(GLib.ChecksumType.SHA256);
            checksum.update(new TextEncoder().encode(word));
            assertTrue(!known.has(checksum.get_string()), `${file} holds a known client id`);
        }
    }
});

// ---- the secret check itself: it must find what it is meant to find (positive controls)

const CHECKER = `${root}/tools/check-secrets.py`;

function run(cwd, argv, env = []) {
    const names = new Set(env.map(entry => entry.slice(0, entry.indexOf('='))));
    const inherited = GLib.get_environ().filter(entry => !names.has(entry.slice(0, entry.indexOf('='))));
    const [, stdout, stderr, status] = GLib.spawn_sync(cwd, argv, [...inherited, ...env], GLib.SpawnFlags.SEARCH_PATH, null);
    return {out: decoder.decode(stdout ?? new Uint8Array()), err: decoder.decode(stderr ?? new Uint8Array()), ok: status === 0};
}

/** Run the checker against a scratch repository and an optional synthetic config. */
function checkStaged(files, {knownHashes = '', providers = {}} = {}) {
    const repo = tmpDir();
    run(repo, ['git', 'init', '-q']);
    GLib.mkdir_with_parents(`${repo}/tests`, 0o755);
    GLib.file_set_contents(`${repo}/tests/known-ids.sha256`, knownHashes);
    for (const [name, content] of Object.entries(files))
        GLib.file_set_contents(`${repo}/${name}`, content);
    run(repo, ['git', 'add', '-A']);
    const config = `${repo}/fixture-config/gnome-ai-quota`;
    GLib.mkdir_with_parents(config, 0o700);
    GLib.file_set_contents(`${config}/providers.local.json`, JSON.stringify({version: 1, providers}));
    return run(repo, ['python3', '-I', CHECKER], [`XDG_CONFIG_HOME=${repo}/fixture-config`]);
}

test('secret check: a clean change passes', () => {
    assertEqual(checkStaged({'notes.md': 'nothing to see here, just words and a path/to/file.js\n'}).ok, true);
});

test('secret check: local client values stay out of the report', () => {
    const value = 'arbitrary-synthetic-client-value';
    const providers = {codex: {clientId: 'fixture-app', clientSecret: value}};
    const result = checkStaged({'notes.md': `value=${value}\n`}, {providers});
    assertEqual(result.ok, false);
    assertTrue(result.err.includes('holds a value from your providers.local.json'));
    assertTrue(!result.err.includes(value) && !result.out.includes(value));
});

test('secret check: credential formats are found, and the finding does not print the secret', () => {
    const secret = `GOCSPX-${'a1B2c3D4'.repeat(4)}`;
    const jwt = `eyJ${'a'.repeat(20)}.eyJ${'b'.repeat(20)}.${'c'.repeat(20)}`;
    // Built here, so this file does not itself contain what the checker looks for.
    const key = `-----BEGIN ${'RSA PRIVATE'} KEY-----\n`;
    for (const [content, kind] of [[secret, 'a Google client secret'], [jwt, 'a JSON web token'], [key, 'a private key'], [`sk-${'x'.repeat(30)}`, 'an API token']]) {
        const result = checkStaged({'config.txt': `value = ${content}\n`});
        assertEqual(result.ok, false);
        assertTrue(result.err.includes(kind), result.err);
        assertTrue(!result.err.includes(content.slice(0, 20)), 'the secret was printed');
    }
});

test('secret check: a word whose hash is on the known list is found, wherever it sits', () => {
    const id = 'app_FakeIdForTheTest12345678';
    const checksum = new GLib.Checksum(GLib.ChecksumType.SHA256);
    checksum.update(new TextEncoder().encode(id));
    const hashes = `${checksum.get_string()}\n`;
    for (const content of [`id=${id}`, `see ${id}.`, `https://x.test/path/${id}/more`]) {
        const result = checkStaged({'doc.md': `${content}\n`}, {knownHashes: hashes});
        assertEqual([content, result.ok, result.err.includes('known client id')], [content, false, true]);
    }
    assertEqual(checkStaged({'doc.md': 'app_SomethingElseEntirely12345\n'}, {knownHashes: hashes}).ok, true);
});

test('structure: what the alert code subscribes to, it also lets go of', () => {
    for (const path of ['lib/ui/notifier.js', 'lib/services/alertService.js', 'lib/services/power.js']) {
        const source = text(path);
        const pairs = [[/\.connect\(/g, /\.disconnect\(/g], [/\.setTimeout\(/g, /\.clearTimeout\(/g], [/signal_subscribe\(/g, /signal_unsubscribe\(/g]];
        for (const [open, close] of pairs) {
            const opened = (source.match(open) ?? []).length;
            assertTrue(opened === 0 || (source.match(close) ?? []).length > 0, `${path}: ${open} without ${close}`);
        }
    }
});

import {KEPT_KEYS, RESET_KEYS, keysToReset} from '../lib/core/defaults.js';

test('defaults: every setting is either restored or kept, and none is both', () => {
    const directory = Gio.File.new_for_path(`${root}/schemas`);
    const enumerator = directory.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
    let xml = '';
    for (let info = enumerator.next_file(null); info !== null; info = enumerator.next_file(null)) {
        if (info.get_name().endsWith('.gschema.xml'))
            xml += text(`schemas/${info.get_name()}`);   // every schema file, not only the last
    }
    const keys = [...xml.matchAll(/<key name="([^"]+)"/g)].map(match => match[1]);
    assertTrue(keys.length > 20, 'the schema was read');
    assertEqual(keys.filter(key => !RESET_KEYS.includes(key) && !KEPT_KEYS.includes(key)), []);
    assertEqual([...RESET_KEYS, ...KEPT_KEYS].filter(key => !keys.includes(key)), []);   // no stale names
    assertEqual(RESET_KEYS.filter(key => KEPT_KEYS.includes(key)), []);
    assertEqual(new Set([...RESET_KEYS, ...KEPT_KEYS]).size, RESET_KEYS.length + KEPT_KEYS.length);
    assertEqual(keysToReset(['theme', 'account-status', 'nope']), ['theme']);
});

test('metadata: identity, schema and catalog names agree with the files in the repository', () => {
    const read = path => decoder.decode(GLib.file_get_contents(`${root}/${path}`)[1]);
    const metadata = JSON.parse(read('metadata.json'));
    assertTrue(/^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+$/.test(metadata.uuid), 'uuid is name@domain');
    assertTrue(/^\d+\.\d+\.\d+$/.test(metadata['version-name']), 'version-name is semantic');
    assertEqual(metadata['shell-version'], ['50', '51']);
    for (const path of sources('lib/ui'))
        assertTrue(!/\bvertical\s*:\s*true\b/.test(read(path)), `${path} uses orientation rather than the removed vertical property`);
    assertTrue(GLib.file_test(`${root}/schemas/${metadata['settings-schema']}.gschema.xml`, GLib.FileTest.IS_REGULAR), 'the settings schema file exists');
    assertTrue(read(`schemas/${metadata['settings-schema']}.gschema.xml`).includes(`id="${metadata['settings-schema']}"`), 'the schema id matches metadata');
    assertTrue(GLib.file_test(`${root}/po/${metadata['gettext-domain']}.pot`, GLib.FileTest.IS_REGULAR), 'the translation template uses the declared domain');
});

test('logging: nothing outside the journal sink writes to the console, and every event used is in the catalog', async () => {
    const {EVENTS, LEVELS} = await import('../lib/core/logEvents.js');
    const files = [...sources('lib'), 'extension.js', 'prefs.js'].filter(path => !['lib/services/diagnostics.js', 'lib/core/log.js'].includes(path));
    const direct = files.filter(path => /(^|[^\w.])(console\.(log|warn|error|info|debug)|print|printerr|logError)\s*\(|(^|[^\w.])log\s*\(/m.test(
        text(path).replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')));
    assertEqual(direct, []);
    const unknown = files.flatMap(path => [...text(path).matchAll(/(?:diag|logger|_logger)\.log\(\s*'([^']+)'/g)]
        .map(match => match[1]).filter(name => !Object.hasOwn(EVENTS, name)).map(name => `${path}: ${name}`));
    assertEqual(unknown, []);
    // The schema's enum and the logger's levels cannot drift apart.
    const schema = text('schemas/org.gnome.shell.extensions.gnome-ai-quota.gschema.xml');
    const nicks = [...schema.match(/LogLevel">([\s\S]*?)<\/enum>/)[1].matchAll(/nick="([a-z]+)"/g)].map(match => match[1]);
    assertEqual(nicks, LEVELS);
});

// Count `catch` blocks whose body holds only comments. A brace scanner, not a regular expression:
// nested quantifiers over comments can backtrack exponentially.
function silentCatchCount(source) {
    const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
    let count = 0;
    for (let at = code.indexOf('catch'); at !== -1; at = code.indexOf('catch', at + 5)) {
        let index = at + 5;
        while (index < code.length && /\s/.test(code[index])) index++;
        if (code[index] === '(') {
            index = code.indexOf(')', index);
            if (index === -1) break;
            index++;
            while (index < code.length && /\s/.test(code[index])) index++;
        }
        if (code[index] !== '{') continue;
        let depth = 1, end = index + 1;
        while (end < code.length && depth > 0) {
            if (code[end] === '{') depth++;
            else if (code[end] === '}') depth--;
            end++;
        }
        if (code.slice(index + 1, end - 1).trim() === '')
            count++;
    }
    return count;
}

test('logging: the number of catch blocks that swallow an error silently does not grow', () => {
    // A ratchet (docs/adr/0011): a new failure path either logs, rethrows, or lowers this number.
    const SILENT_CATCHES_NOW = 21;
    let count = 0;
    for (const path of [...sources('lib'), 'extension.js', 'prefs.js'])
        count += silentCatchCount(text(path));
    assertTrue(count <= SILENT_CATCHES_NOW, `${count} silent catch blocks (limit ${SILENT_CATCHES_NOW}): log the failure or lower the limit`);
});

test('logging: the event table in docs/logging.md is the catalog', async () => {
    const {EVENTS} = await import('../lib/core/logEvents.js');
    const rows = Object.entries(EVENTS).map(([name, spec]) =>
        `| \`${name}\` | ${spec.level} | ${Object.keys(spec.fields).map(field => `\`${field}\``).join(', ') || '–'} | ${spec.text} |`);
    const doc = text('docs/logging.md');
    const table = doc.match(/<!-- events:start -->\n\| Event[^\n]*\n\|---[^\n]*\n([\s\S]*?)\n<!-- events:end -->/)?.[1];
    assertEqual(table?.split('\n'), rows);
});
