import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {providerIdForConnector} from '../core/connectors.js';
import {TokenError} from '../oauth/tokenManager.js';
import {ensurePrivateDirectory, fileAsync} from './disconnectStore.js';

/** A durable marker per connector. The caller owns the portable profile lease. */
export function openRotationJournal(directory, connectorId) {
    if (!providerIdForConnector(connectorId))
        throw new Error('Invalid rotation connector');
    const path = GLib.build_filenamev([directory, `rotation-${connectorId}.json`]);
    const file = Gio.File.new_for_path(path);
    const valid = id => /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id);

    async function read() {
        try {
            const info = await fileAsync(file, 'query_info',
                ['standard::size,standard::type', Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS]);
            if (info.get_file_type() !== Gio.FileType.REGULAR || info.get_size() > 256)
                throw new Error('Invalid rotation journal');
            const [, data] = GLib.file_get_contents(path);
            const intent = data.length <= 256 ? JSON.parse(new TextDecoder().decode(data)) : undefined;
            if (intent !== null && (!valid(intent?.id) || typeof intent?.generation !== 'string' ||
                intent.generation.length > 64 || intent.generation.length === 0))
                throw new Error('Invalid rotation journal');
            return intent;
        } catch (error) {
            if (error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND))
                return null;
            throw error;
        }
    }

    function write(id) {
        GLib.file_set_contents_full(path, new TextEncoder().encode(JSON.stringify(id)),
            GLib.FileSetContentsFlags.CONSISTENT | GLib.FileSetContentsFlags.DURABLE, 0o600);
    }

    return {
        async begin(generation) {
            await ensurePrivateDirectory(directory);
            if (await read())
                throw new TokenError('reconnect');
            const id = GLib.uuid_string_random();
            write({id, generation});
            return id;
        },
        async reconcile(tokens) {
            const intent = await read();
            if (!intent)
                return;
            if (tokens?.rotationId !== intent.id || tokens.gen !== intent.generation)
                throw new TokenError('reconnect');
            write(null);
        },
        async cancel(id) {
            if ((await read())?.id === id)
                write(null);
        },
        async acknowledgeReplacement(tokens) {
            const intent = await read();
            if (intent && tokens?.gen && tokens.gen !== intent.generation)
                write(null);
        },
    };
}
