/* global TextDecoder, printerr */
import Gio from 'gi://Gio';
import GioUnix from 'gi://GioUnix';
import GLib from 'gi://GLib';

import {createPkce} from '../lib/oauth/pkce.js';
import {randomBytes, sha256} from '../lib/oauth/crypto.js';
import {startLogin} from '../lib/oauth/flow.js';
import {createHttp} from '../lib/services/http.js';
import {createLocalConfigCache} from '../lib/services/localConfig.js';
import {onTermination} from '../lib/services/termination.js';
import {hasTerminal, restoreTerminal, terminalCommand} from './elfvision-tui.js';

Gio._promisify(Gio.InputStream.prototype, 'read_bytes_async', 'read_bytes_finish');

export async function readInput(maxLength, cancellable = null) {
    const input = new GioUnix.InputStream({fd: 0, close_fd: false});
    const bytes = [];
    while (bytes.length <= maxLength) {
        const result = await input.read_bytes_async(Math.min(256, maxLength + 1 - bytes.length),
            GLib.PRIORITY_DEFAULT, cancellable);
        const chunk = result.get_data();
        if (!chunk?.length)
            break;
        const newline = chunk.indexOf(10);
        for (const byte of (newline < 0 ? chunk : chunk.slice(0, newline)))
            bytes.push(byte);
        if (newline >= 0)
            break;
    }
    if (!bytes.length || bytes.length > maxLength)
        throw Object.assign(new Error('Invalid input'), {code: 'invalid_input'});
    return new TextDecoder().decode(new Uint8Array(bytes)).replace(/\r$/, '');
}

export async function terminalLogin(meta, {readConfig = id => createLocalConfigCache().get(id),
    makeHttp = createHttp, timeoutSecs} = {}) {
    if (!hasTerminal())
        throw Object.assign(new Error('OAuth requires a terminal'), {code: 'terminal_required'});
    const config = await readConfig(meta.id);
    if (!config)
        throw Object.assign(new Error('OAuth client configuration missing'), {code: 'oauth_config_missing'});
    const original = terminalCommand(['stty', '-g'], true);
    if (!original.success)
        throw new Error('Could not read terminal settings');

    const http = makeHttp({allowedHosts: meta.oauth.authHosts});
    const cancellable = new Gio.Cancellable();
    let login;
    let manual;
    const stop = onTermination(() => { cancellable.cancel(); login?.cancel(); });
    try {
        if (!terminalCommand(['stty', '-echo']).success)
            throw new Error('Could not disable terminal echo');
        login = startLogin({
            spec: meta.oauth, config, http, pkce: createPkce({randomBytes, sha256}),
            now: Date.now, timeoutSecs, messages: {ok: 'Return to Elfvision.', failed: 'Try again from Elfvision.'},
            openUri(url) {
                printerr(`Open this authorization link: ${url}`);
                if (!GLib.getenv('SSH_CONNECTION'))
                    Gio.AppInfo.launch_default_for_uri(url, null);
            },
        });
        printerr('If the browser cannot return here, paste the final callback address or the provider code.');
        manual = readInput(8192, cancellable).then(input => {
            login.submit(input);
            return login.done;
        });
        return await Promise.race([login.done, manual]);
    } finally {
        cancellable.cancel();
        login?.cancel();
        http.dispose?.();
        stop();
        try { await manual?.catch(() => {}); }
        finally { restoreTerminal(original.stdout); }
    }
}

export async function readKey({stdin = false} = {}) {
    if (stdin)
        return readInput(512);
    if (!hasTerminal())
        throw Object.assign(new Error('API key requires a terminal or --stdin'), {code: 'terminal_required'});
    const original = terminalCommand(['stty', '-g'], true);
    if (!original.success)
        throw new Error('Could not read terminal settings');
    const cancellable = new Gio.Cancellable();
    const stop = onTermination(() => cancellable.cancel());
    try {
        if (!terminalCommand(['stty', '-echo']).success)
            throw new Error('Could not disable terminal echo');
        printerr('API key:');
        return await readInput(512, cancellable);
    } finally {
        stop();
        restoreTerminal(original.stdout);
    }
}
