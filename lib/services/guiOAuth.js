import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {MAX_BYTES, parseLocalConfig} from '../core/localConfig.js';
import {randomBytes, sha256} from '../oauth/crypto.js';
import {startLogin} from '../oauth/flow.js';
import {createPkce} from '../oauth/pkce.js';
import {ensurePrivateDirectory} from './disconnectStore.js';
import {createHttp} from './http.js';
import {acquireKernelLock} from './kernelLock.js';
import {localConfigPath, readLocalConfig, readLocalConfigAsync} from './localConfig.js';

function problem(code) {
    return Object.assign(new Error(code), {code});
}

export async function guiLogin(meta, {readConfig = async id => (await readLocalConfigAsync()).providers[id], makeHttp = createHttp,
    startOAuth = startLogin, authorize, readInput, cancellable, timeoutSecs} = {}) {
    if (cancellable?.is_cancelled())
        throw problem('cancelled');
    const client = await readConfig(meta.id);
    if (!client)
        throw problem('oauth_config_missing');
    if (!authorize)
        throw problem('authorization_unavailable');
    if (cancellable?.is_cancelled())
        throw problem('cancelled');

    const {oauth} = meta;
    const {host, port, fallbackPort} = oauth.defaultRedirect;
    const http = makeHttp({allowedHosts: oauth.authHosts});
    const start = redirectPort => startOAuth({
        spec: oauth,
        config: {...client, redirectHost: client.redirectHost ?? host, redirectPort},
        http, pkce: createPkce({randomBytes, sha256}), openUri() {}, now: Date.now, timeoutSecs,
        messages: {ok: 'Return to Elfvision.', failed: 'Try again from Elfvision.'},
    });

    let login;
    let cancellation;
    let active = true;
    try {
        try {
            login = start(client.redirectPort ?? port);
        } catch (error) {
            if (error.code !== 'port_busy' || !fallbackPort || client.redirectPort !== undefined)
                throw error;
            login = start(fallbackPort);
        }
        cancellation = cancellable?.connect(() => login.cancel());
        const interaction = Promise.resolve().then(() => authorize(login.authUrl)).then(async () => {
            if (readInput && active && !cancellable?.is_cancelled()) {
                const input = await readInput('oauth-code');
                if (active && !cancellable?.is_cancelled())
                    login.submit(input);
            }
            return login.done;
        });
        return await Promise.race([login.done, interaction]);
    } finally {
        active = false;
        if (cancellation)
            cancellable.disconnect(cancellation);
        login?.cancel();
        await http.dispose?.();
    }
}

export async function writeOAuthClient(id, input, {localPath = localConfigPath(), preserveExisting = false} = {}) {
    if (typeof input !== 'string' || input.length > MAX_BYTES)
        throw problem('invalid_input');
    const text = input.trim();
    let patch;
    try {
        patch = text.startsWith('{') ? JSON.parse(text) : {clientId: text};
    } catch (_error) {
        throw problem('invalid_input');
    }
    if (id === 'gemini-api' && patch?.installed) {
        const {client_id, client_secret} = patch.installed;
        patch = {clientId: client_id, clientSecret: client_secret};
    }
    if (!patch || typeof patch.clientId !== 'string')
        throw problem('invalid_input');

    const directory = GLib.path_get_dirname(localPath);
    await ensurePrivateDirectory(directory, {owned: false});
    const info = Gio.File.new_for_path(directory).query_info('unix::mode,unix::uid',
        Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
    if ((info.get_attribute_uint32('unix::mode') & 0o022) !== 0 ||
        info.get_attribute_uint32('unix::uid') !== new Gio.Credentials().get_unix_user())
        throw problem('oauth_config_unsafe');
    // Use the same sidecar as the standalone OAuth importer.
    const lockPath = localPath.replace(/(?:\.[^/.]+)?$/, '.lock');
    const lease = await acquireKernelLock(Gio.File.new_for_path(lockPath), {waitMs: 3000});
    try {
        const current = readLocalConfig(localPath);
        if (current.problems.length)
            throw problem('oauth_config_unsafe');
        const old = current.providers[id];
        if (preserveExisting && old?.clientId)
            return false;
        const client = {...old, ...patch};
        if (patch.clientSecret === null || (old?.clientId !== client.clientId && !Object.hasOwn(patch, 'clientSecret')))
            delete client.clientSecret;
        if (id === 'gemini-api' && !client.clientSecret)
            throw problem('invalid_input');
        const data = {version: 1, providers: {...current.providers, [id]: client}};
        const serialized = JSON.stringify(data);
        const bytes = new TextEncoder().encode(serialized);
        if (bytes.length > MAX_BYTES || parseLocalConfig(serialized).problems.length)
            throw problem('invalid_input');
        GLib.file_set_contents_full(localPath, bytes,
            GLib.FileSetContentsFlags.CONSISTENT | GLib.FileSetContentsFlags.DURABLE, 0o600);
    } finally {
        lease.close(null);
    }
}
