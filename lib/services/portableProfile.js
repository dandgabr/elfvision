import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {decodeConnectors, isRetiredConnector, validateConnectors} from '../core/connectors.js';
import {normalizeAlertSettings} from '../core/alerts.js';
import {demoSnapshots} from '../core/fixtures.js';
import {SCENARIOS} from '../providers/demo.js';
import {ensurePrivateDirectory, fileAsync} from './disconnectStore.js';
import {acquireKernelLock} from './kernelLock.js';
import {readAlertSettings} from './alertService.js';

const maxProfileBytes = 128 * 1024;
const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const empty = () => ({connectors: [], paused: [], terms: [],
    demo: {connectors: [], connected: [], order: [], scenario: 'steady'}, order: []});
const objectPath = /^\/(?:[A-Za-z0-9_]+(?:\/[A-Za-z0-9_]+)*)?$/;

export const APPEARANCE_CHOICES = Object.freeze({
    colorScheme: Object.freeze(['system', 'light', 'dark']),
    clockFormat: Object.freeze(['system', '12h', '24h']),
});

export function portableAppearance(value) {
    return Object.fromEntries(Object.entries(APPEARANCE_CHOICES).map(([key, choices]) =>
        [key, choices.includes(value?.[key]) ? value[key] : choices[0]]));
}

export function sharedAppearanceChoice(configuration, key) {
    if (!configuration?.profile || (Array.isArray(configuration.appearanceConfigured) &&
        !configuration.appearanceConfigured.includes(key)))
        return undefined;
    const value = configuration.appearance?.[key];
    return APPEARANCE_CHOICES[key].includes(value) ? value : undefined;
}

function validateBindings(raw, connectors) {
    const entries = Object.entries(raw ?? {});
    if (entries.some(([id]) => !connectors.some(connector => connector.id === id)))
        throw new Error('Invalid credential binding connector');
    return Object.fromEntries(entries.map(([id, ref]) => {
        if (ref?.backend !== 'secret-service' || !objectPath.test(ref.collection ?? '') ||
            !objectPath.test(ref.item ?? '') || !ref.item.startsWith(`${ref.collection}/`) ||
            !/^[a-f0-9]{32}$/i.test(ref.busId ?? '') || !/^:\d+(?:\.\d+)+$/.test(ref.owner ?? ''))
            throw new Error('Invalid credential binding');
        return [id, {backend: ref.backend, collection: ref.collection, item: ref.item,
            busId: ref.busId, owner: ref.owner, ...(uuidPattern.test(ref.bindingId ?? '') ? {bindingId: ref.bindingId} : {})}];
    }));
}

function validateTransfers(raw, connectors, bindings) {
    return Object.fromEntries(Object.entries(raw ?? {}).map(([id, move]) => {
        if (!uuidPattern.test(move?.id ?? '') || !objectPath.test(move.target ?? '') ||
            move.target === '/' || typeof move.published !== 'boolean')
            throw new Error('Invalid vault transfer');
        const source = validateBindings({[id]: move.source}, connectors)[id];
        const bound = bindings[id];
        if (move.target === source.collection || !bound ||
            (move.published && (bound.collection !== move.target || bound.bindingId !== move.id)) ||
            (!move.published && JSON.stringify(bound) !== JSON.stringify(source)))
            throw new Error('Inconsistent vault transfer');
        return [id, {id: move.id, source, target: move.target, published: move.published}];
    }));
}

function strings(value) {
    if (!Array.isArray(value) || value.length > 64 ||
        value.some(item => typeof item !== 'string' || item.length > 100))
        throw new Error('Invalid profile settings');
    return [...new Set(value)];
}

function validate(data) {
    if (data?.version !== 1 || !uuidPattern.test(data.id ?? '') ||
        !Number.isSafeInteger(data.revision) || data.revision < 1 ||
        !['gnome', 'new'].includes(data.migration))
        throw new Error('Invalid portable profile');

    const connectors = validateConnectors(data.connectors, {includeRetired: true});
    const bindings = validateBindings(data.bindings, connectors);
    const savedDemo = validateConnectors(data.demo?.connectors, {includeRetired: true});
    const useSamples = data.demo?.configured !== true && savedDemo.length === 0;
    const demoConnectors = useSamples ? demoSnapshots(0, {includeApi: true}).map(({id, name}) =>
        ({id, providerId: id, label: name, username: ''})) : savedDemo;
    return {
        version: 1, id: data.id, revision: data.revision, migration: data.migration,
        connectors, bindings,
        transfers: validateTransfers(data.transfers, connectors, bindings),
        paused: strings(data.paused), terms: strings(data.terms), order: strings(data.order),
        alertRules: normalizeAlertSettings(data.alertRules),
        terminalAlerts: data.terminalAlerts !== false,
        autoStartLive: data.autoStartLive !== false,
        appearance: Object.fromEntries(Object.entries(APPEARANCE_CHOICES)
            .filter(([key, choices]) => choices.includes(data.appearance?.[key]))
            .map(([key]) => [key, data.appearance[key]])),
        demo: {
            configured: true,
            connectors: demoConnectors,
            connected: useSamples ? demoConnectors.map(({id}) => id) : strings(data.demo?.connected),
            order: strings(data.demo?.order),
            scenario: SCENARIOS.includes(data.demo?.scenario) ? data.demo.scenario : 'steady',
        },
    };
}

// Disk keeps both the connector and its vault references for a future version.
// Service clients and mutations receive the same supported-only view.
function connectorView(profile, retired) {
    const matches = id => isRetiredConnector(id) === retired;
    const ids = values => values.filter(matches);
    const entries = values => values.filter(entry => matches(entry.id));
    const references = values => Object.fromEntries(Object.entries(values).filter(([id]) => matches(id)));
    return {...profile, connectors: entries(profile.connectors), paused: ids(profile.paused), order: ids(profile.order),
        bindings: references(profile.bindings), transfers: references(profile.transfers),
        demo: {...profile.demo, connectors: entries(profile.demo.connectors),
            connected: ids(profile.demo.connected), order: ids(profile.demo.order)}};
}

function preserveRetired(next, previous) {
    const retired = connectorView(previous, true);
    return {...next, connectors: [...next.connectors, ...retired.connectors],
        paused: [...next.paused, ...retired.paused], order: [...next.order, ...retired.order],
        bindings: {...next.bindings, ...retired.bindings}, transfers: {...next.transfers, ...retired.transfers},
        demo: {...next.demo, connectors: [...next.demo.connectors, ...retired.demo.connectors],
            connected: [...next.demo.connected, ...retired.demo.connected], order: [...next.demo.order, ...retired.demo.order]}};
}

export function captureLegacyProfile(settings) {
    return {
        connectors: decodeConnectors(settings.get_string('connectors'), {includeRetired: true}),
        paused: settings.get_strv('untracked-providers'),
        terms: settings.get_strv('terms-acknowledged'),
        order: settings.get_strv('popup-connector-order'),
        alertRules: readAlertSettings(settings),
        terminalAlerts: settings.get_boolean('notifications-enabled'),
        appearance: {
            colorScheme: settings.get_string('color-scheme'),
            clockFormat: settings.get_string('clock-format'),
        },
        demo: {
            connectors: decodeConnectors(settings.get_string('demo-connectors'), {includeRetired: true}),
            connected: settings.get_strv('demo-connected-connectors'),
            order: settings.get_strv('demo-popup-connector-order'),
            scenario: settings.get_string('demo-scenario'),
        },
    };
}

export function openPortableProfile(directory = null) {
    const configDirectory = directory ?? GLib.build_filenamev([GLib.get_user_config_dir(), 'elfvision']);
    directory ??= GLib.build_filenamev([GLib.get_home_dir(), '.local', 'state', 'elfvision']);
    const locator = Gio.File.new_for_path(GLib.build_filenamev([directory, 'profile-location.json']));
    const lockFile = Gio.File.new_for_path(GLib.build_filenamev([directory, 'profile.lock']));

    async function read(file, limit) {
        try {
            const info = await fileAsync(file, 'query_info',
                ['standard::size,standard::type', Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS]);
            if (info.get_file_type() !== Gio.FileType.REGULAR || info.get_size() > limit)
                throw new Error('Invalid portable profile file');
            const [, contents] = await new Promise((resolve, reject) => file.load_contents_async(null, (source, result) => {
                try { resolve(source.load_contents_finish(result)); } catch (error) { reject(error); }
            }));
            if (contents.length > limit)
                throw new Error('Invalid portable profile file');
            return JSON.parse(new TextDecoder().decode(contents));
        } catch (error) {
            if (error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND))
                return null;
            throw error;
        }
    }

    async function pathForProfile() {
        const recorded = await read(locator, 4096);
        if (recorded !== null) {
            if (typeof recorded !== 'string' || !GLib.path_is_absolute(recorded) ||
                GLib.path_get_basename(recorded) !== 'profile.json')
                throw new Error('Invalid portable profile location');
            return recorded;
        }
        const transitional = GLib.build_filenamev([directory, 'profile.json']);
        if (Gio.File.new_for_path(transitional).query_exists(null))
            return transitional;
        return GLib.build_filenamev([configDirectory, 'profile.json']);
    }

    const readProfile = async () => read(Gio.File.new_for_path(await pathForProfile()), maxProfileBytes);

    async function loadSaved() {
        const value = await readProfile();
        return value === null ? null : validate(value);
    }

    async function load() {
        const profile = await loadSaved();
        return profile === null ? null : connectorView(profile, false);
    }

    function durableFile(path, bytes) {
        GLib.file_set_contents_full(path, bytes,
            GLib.FileSetContentsFlags.CONSISTENT | GLib.FileSetContentsFlags.DURABLE, 0o600);
    }

    async function persist(data) {
        const normalized = validate(data);
        const bytes = new TextEncoder().encode(JSON.stringify(normalized));
        if (bytes.length > maxProfileBytes)
            throw new Error('Portable profile limit exceeded');
        const path = await pathForProfile();
        await ensurePrivateDirectory(GLib.path_get_dirname(path));
        const newLocation = await read(locator, 4096) === null;
        if (newLocation)
            durableFile(locator.get_path(), new TextEncoder().encode(JSON.stringify(path)));
        durableFile(path, bytes);
        if (newLocation) {
            const parents = new Set([GLib.path_get_dirname(directory), GLib.path_get_dirname(GLib.path_get_dirname(path))]);
            const sync = Gio.Subprocess.new(['/usr/bin/sync', '--', ...parents],
                Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE);
            await new Promise((resolve, reject) => sync.wait_check_async(null, (source, result) => {
                try { source.wait_check_finish(result); resolve(); } catch (error) { reject(error); }
            }));
        }
        return normalized;
    }

    let held = null;
    return {
        async acquire() {
            if (held)
                throw new Error('Profile lease already acquired');
            await ensurePrivateDirectory(directory);
            const lock = await acquireKernelLock(lockFile);
            held = lock;
            return {close() {
                if (held !== lock)
                    return;
                held = null;
                lock.close(null);
            }};
        },
        load,
        async loadPanelMetadata() {
            const data = await readProfile();
            if (data?.version !== 1 || !uuidPattern.test(data.id ?? ''))
                return null;
            const connectors = validateConnectors(data.connectors, {includeRetired: true})
                .filter(({id}) => !isRetiredConnector(id)).map(({id, label}) => ({id, label}));
            return {id: data.id, connectors};
        },
        async initialize(legacy = null) {
            if (!held)
                throw new Error('Profile lease required');
            const existing = await load();
            if (existing)
                return existing;
            const saved = await persist({version: 1, id: GLib.uuid_string_random(), revision: 1,
                migration: legacy ? 'gnome' : 'new', ...(legacy ?? empty())});
            return connectorView(saved, false);
        },
        async update(transform) {
            if (!held)
                throw new Error('Profile lease required');
            const previous = await loadSaved();
            if (!previous)
                throw new Error('Profile not initialized');
            const next = preserveRetired(transform(connectorView(previous, false)), previous);
            const saved = await persist({...next, version: 1, id: previous.id,
                revision: previous.revision + 1, migration: previous.migration});
            return connectorView(saved, false);
        },
    };
}
