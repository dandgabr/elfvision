import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {loadSnapshotCache, publicSnapshot} from './demoRuntime.js';
import {openPortableProfile} from './portableProfile.js';

export function orderConnectors(config) {
    const byId = new Map(config.connectors.map(entry => [entry.id, entry]));
    return [...new Set([...config.order, ...byId.keys()])].filter(id => byId.has(id)).map(id => ({
        ...byId.get(id), paused: config.paused.includes(id), intervalMs: 5 * 60 * 1000,
    }));
}

export function cacheFor(profileId) {
    const directory = GLib.build_filenamev([GLib.get_user_cache_dir(), 'elfvision', 'live', profileId]);
    const file = Gio.File.new_for_path(GLib.build_filenamev([directory, 'snapshots.json']));
    return {directory, file};
}

export async function readLiveStatus(profile = openPortableProfile()) {
    const config = await profile.load();
    if (!config)
        return publicSnapshot([], [], 'live', 'default');
    const {file} = cacheFor(config.id);
    return publicSnapshot(await loadSnapshotCache(file), orderConnectors(config), 'live', config.id);
}
