// Run with gjs -m tests/kdeThemes.test.js; no desktop or personal theme data is used.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import System from 'system';
import {assertEqual, runAll, test} from './harness.js';
import * as Appearance from '../desktop/kde/themePresentation.mjs';

const repo = Gio.File.new_for_uri(import.meta.url).get_parent().get_parent().get_path();
function runCatalog(home) {
    const launcher = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE});
    launcher.setenv('XDG_DATA_HOME', home, true);
    const process = launcher.spawnv(['gjs', '-m', `${repo}/desktop/kde/themeCatalog.js`]);
    const [, output, error] = process.communicate_utf8(null, null);
    if (!process.get_successful())
        throw new Error(error);
    return JSON.parse(output);
}

test('Plasma catalog validates local themes and retains built-ins when replacements are rejected', () => {
    const data = GLib.dir_make_tmp('elfvision-themes-XXXXXX');
    try {
        const directory = `${data}/gnome-ai-quota/themes`;
        const write = (id, contents) => {
            GLib.mkdir_with_parents(`${directory}/${id}`, 0o700);
            GLib.file_set_contents(`${directory}/${id}/theme.json`, contents);
        };
        const sample = JSON.parse(new TextDecoder().decode(GLib.file_get_contents(`${repo}/themes/builtin/linear-saas/theme.json`)[1]));
        write('linear-saas', JSON.stringify({...sample, name: 'Local override'}));
        write('glassmorphism', '{');
        write('oversize', ' '.repeat(64 * 1024 + 1));
        write('wrong-id', JSON.stringify(sample));
        write('bad-color', JSON.stringify({...sample, id: 'bad-color', schemes: {light: {...sample.schemes.light, fg: 'url(/tmp/file)'}, dark: sample.schemes.dark}}));
        write('bad-font', JSON.stringify({...sample, id: 'bad-font', fonts: {body: 'url(file:///tmp/file)'}}));
        Gio.File.new_for_path(`${directory}/external`).make_symbolic_link(`${repo}/themes/builtin/solarpunk`, null);
        const local = runCatalog(data);
        const override = local.entries.find(entry => entry.id === 'linear-saas');
        assertEqual([override.name, override.origin, override.effects.material], ['Local override', 'local', 'opaque']);
        assertEqual(local.entries.find(entry => entry.id === 'glassmorphism').origin, 'builtin');
        assertEqual(local.rejected.map(entry => entry.id).sort(), ['bad-color', 'bad-font', 'external', 'glassmorphism', 'oversize', 'wrong-id']);
        const enumerator = Gio.File.new_for_path(`${repo}/themes/builtin`)
            .enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
        const ids = [];
        for (let item = enumerator.next_file(null); item; item = enumerator.next_file(null))
            ids.push(item.get_name());
        enumerator.close(null);
        assertEqual(local.entries.map(entry => entry.id).sort(), ids.sort());
        assertEqual(local.suggested.some(entry => entry.family === 'Inter'), true);
    } finally {
        Gio.Subprocess.new(['rm', '-rf', '--', data], Gio.SubprocessFlags.NONE).wait_check(null);
    }
});

test('Plasma materials honor transparency, theme compatibility and native blur independently of effects', () => {
    const glass = {preferredMaterial: 'frosted-glass', compatibleMaterials: ['opaque', 'translucent', 'frosted-glass']};
    assertEqual(Appearance.appliedMaterial(glass, 'system', true, true), 'frosted-glass');
    assertEqual(Appearance.appliedMaterial(glass, 'system', true, false), 'translucent');
    assertEqual(Appearance.appliedMaterial(glass, 'decorative-glass', true, true), 'translucent');
    assertEqual(Appearance.appliedMaterial(glass, 'system', false, true), 'opaque');
    assertEqual(Appearance.appliedMaterial({...glass, compatibleMaterials: ['opaque']}, 'frosted-glass', true, true), 'opaque');
    assertEqual(Appearance.motionDuration('full', true, 1), 0);
    assertEqual(Appearance.motionDuration('full', false, 100), 0);
    assertEqual(Appearance.motionDuration('off', true, 100), 0);
    assertEqual(Appearance.motionDuration('subtle', true, 100), 100);
});

test('Plasma theme colors remain legible and unavailable font families use declared fallback', () => {
    const entry = {id: 'sample', origin: 'builtin', schemes: {light: {
        bg: '#fffffe', fg: '#eeeeee', surface: '#fdfdfd', border: '#dddddd', accent: '#f4eeee',
    }}, fonts: {body: {name: 'Absent', fallbacks: ['Installed'], generic: 'sans-serif'}}, effects: {}};
    const result = Appearance.theme([entry], 'sample', 'light', {bg: '#ffffff', fg: '#000000'}, ['Installed']);
    assertEqual(result.bodyFamily, 'Installed');
    assertEqual(Appearance.contrast(result.fg, result.bg) >= 4.5, true);
    assertEqual(Appearance.contrast(result.border, result.surface) >= 3, true);
    assertEqual(Appearance.contrast(result.focus, result.bg) >= 3, true);
});

System.exit(await runAll() ? 1 : 0);
