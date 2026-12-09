// Isolated declarative catalog reader for Plasma. stdout is a single JSON document.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {FONT_MANIFEST} from '../../lib/core/fontManifest.js';
import {validateTheme} from '../../lib/core/theme.js';
import {opticalPreset} from '../../lib/core/themeEffects.js';

const maxBytes = 64 * 1024;
const maxEntries = 128;
const idPattern = /^[a-z0-9][a-z0-9-]{0,63}$/;
const colorPattern = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const genericFonts = /^(?:system-ui|sans-serif|serif|monospace|ui-monospace|cursive)$/i;
const noLinks = Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS;
const summary = info => info.get_file_type() === Gio.FileType.SYMBOLIC_LINK || info.get_is_symlink();
const failure = code => { throw new Error(code); };
const builtinRoot = Gio.File.new_for_uri(import.meta.url).get_parent().get_parent().get_parent().get_child('themes').get_child('builtin');
const localRoot = Gio.File.new_for_path(GLib.build_filenamev([GLib.get_user_data_dir(), 'gnome-ai-quota', 'themes']));

function readTheme(directory, entry, origin) {
    const id = entry.get_name();
    if (!idPattern.test(id) || id === 'system-plasma')
        failure('invalid-id');
    if (summary(entry) || entry.get_file_type() !== Gio.FileType.DIRECTORY)
        failure('unsafe-path');
    const file = directory.get_child(id).get_child('theme.json');
    let info;
    try { info = file.query_info('standard::type,standard::size,standard::is-symlink', noLinks, null); }
    catch (_error) { failure('unreadable'); }
    if (summary(info) || info.get_file_type() !== Gio.FileType.REGULAR)
        failure('unsafe-path');
    if (info.get_size() > maxBytes)
        failure('size-limit');
    const stream = file.read(null);
    let bytes;
    try { bytes = stream.read_bytes(maxBytes + 1, null).toArray(); }
    finally { stream.close(null); }
    if (bytes.length > maxBytes)
        failure('size-limit');
    let raw;
    try { raw = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes)); }
    catch (_error) { failure('invalid-json'); }
    const {theme, problems} = validateTheme(raw);
    if (!theme)
        failure('invalid-tokens');
    if (theme.id !== id)
        failure('id-mismatch');
    if (problems.length)
        failure('invalid-effects');
    if (['light', 'dark'].some(variant => ['surface-2', 'accent-fg', 'ok', 'error'].some(token =>
        Object.hasOwn(raw.schemes[variant], token) && !colorPattern.test(String(raw.schemes[variant][token])))))
        failure('invalid-tokens');
    if (raw.fonts !== undefined && (raw.fonts === null || typeof raw.fonts !== 'object' || Array.isArray(raw.fonts)))
        failure('invalid-fonts');
    for (const role of ['body', 'display', 'mono']) {
        const declared = raw.fonts?.[role];
        if (declared === undefined || theme.fonts[role])
            continue;
        // This literal alias appears in the existing Terminal TUI theme. Resolve it as data.
        if (role !== 'body' && declared === 'var(--font-body)') {
            theme.fonts[role] = theme.fonts.body;
            continue;
        }
        const list = typeof declared === 'string' && declared.split(',').map(part => part.trim());
        if (!list || list.length > 8 || !list.every(part => genericFonts.test(part)))
            failure('invalid-fonts');
        const generic = list[list.length - 1].toLowerCase();
        theme.fonts[role] = {name: '', fallbacks: [], generic: generic === 'system-ui' ? 'sans-serif'
            : generic === 'ui-monospace' ? 'monospace' : generic};
    }
    if (origin === 'local')
        theme.effects = {material: 'opaque', motion: 'none', texture: 'none', opacity: {light: 1, dark: 1}, compatibleMaterials: ['opaque']};
    theme.name = theme.name.replace(/[\u0000-\u001f\u007f]/g, ' ').trim() || id;
    return {...theme, origin, optical: origin === 'builtin' ? opticalPreset(id, theme.effects.material) : null};
}

function scan(directory, origin, entries, rejected) {
    try {
        const directoryInfo = directory.query_info('standard::type,standard::is-symlink', noLinks, null);
        if (summary(directoryInfo) || directoryInfo.get_file_type() !== Gio.FileType.DIRECTORY) {
            rejected.push({id: '', problem: 'unsafe-path'});
            return;
        }
    } catch (error) {
        if (!error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND) || origin === 'builtin')
            rejected.push({id: '', problem: 'unreadable'});
        return;
    }
    let enumerator;
    try { enumerator = directory.enumerate_children('standard::name,standard::type,standard::is-symlink,standard::is-hidden', noLinks, null); }
    catch (_error) {
        rejected.push({id: '', problem: 'unreadable'});
        return;
    }
    try {
        let count = 0;
        for (let entry = enumerator.next_file(null); entry !== null; entry = enumerator.next_file(null)) {
            if (entry.get_is_hidden() || entry.get_name().startsWith('.'))
                continue;
            if (++count > maxEntries) {
                rejected.push({id: '', problem: 'entry-limit'});
                break;
            }
            try {
                const theme = readTheme(directory, entry, origin);
                entries.set(theme.id, theme);
            } catch (error) {
                const id = entry.get_name().replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 64);
                rejected.push({id, problem: error instanceof GLib.Error ? 'unreadable' : error.message});
            }
        }
    } finally { enumerator.close(null); }
}

const entries = new Map();
const rejected = [];
scan(builtinRoot, 'builtin', entries, rejected);
scan(localRoot, 'local', entries, rejected);
print(JSON.stringify({entries: [...entries.values()].sort((a, b) => a.name.localeCompare(b.name)), rejected,
    suggested: FONT_MANIFEST.map(({id, family, size, license}) => ({id, family, size, license}))}));
