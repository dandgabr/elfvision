import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {readLocalConfig} from './localConfig.js';

// Do not rely on another module having promisified the subprocess API first.
Gio._promisify(Gio.Subprocess.prototype, 'wait_check_async', 'wait_check_finish');

const OAUTH_PROVIDERS = new Set(['codex', 'claude', 'antigravity']);
const MAX_DISCOVERY_MS = 90000;
// The helper updates one shared JSON file. Do not allow separate connector views to
// race its read/modify/replace transaction.
let discoveryRunning = false;

/** Runs the existing, provider-scoped importer without exposing its output to the UI or logs. */
export function createClientConfigDiscovery({extensionPath, spawn = argv => Gio.Subprocess.new(argv,
    Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE)} = {}) {
    return {
        async run(providerId, {cancellable = new Gio.Cancellable(), localOutput, publicOnly = false} = {}) {
            if (!OAUTH_PROVIDERS.has(providerId))
                throw Object.assign(new Error('unsupported provider'), {code: 'unsupported'});
            if (discoveryRunning)
                throw Object.assign(new Error('discovery already running'), {code: 'busy'});
            discoveryRunning = true;
            const helper = GLib.build_filenamev([extensionPath, 'tools', 'import-client-ids.py']);
            let child;
            let timeout = GLib.timeout_add(GLib.PRIORITY_DEFAULT, MAX_DISCOVERY_MS, () => {
                timeout = 0;
                child?.force_exit();
                return GLib.SOURCE_REMOVE;
            });
            let cancelHandler = 0;
            try {
                const args = localOutput ? [publicOnly ? '--public-only' : '--local-only', '--output', localOutput] : [];
                child = spawn(['python3', '-I', helper, ...args, providerId]);
                cancelHandler = cancellable.connect(() => child.force_exit());
                await child.wait_check_async(cancellable);
                return true;
            } catch (_error) {
                throw Object.assign(new Error(cancellable.is_cancelled() ? 'cancelled' : 'discovery failed'), {
                    code: cancellable.is_cancelled() ? 'cancelled' : 'failed',
                });
            } finally {
                if (timeout) GLib.source_remove(timeout);
                if (cancelHandler) cancellable.disconnect(cancelHandler);
                try {
                    if (child) {
                        child.force_exit();
                        await child.wait_check_async(null).catch(() => {});
                    }
                } finally {
                    discoveryRunning = false;
                }
            }
        },
    };
}

export async function discoverOAuthClient(providerId, {cancellable, publicOnly} = {}) {
    const path = GLib.dir_make_tmp('elfvision-oauth-client-XXXXXX');
    const directory = Gio.File.new_for_path(path);
    const localOutput = GLib.build_filenamev([path, 'providers.local.json']);
    const extensionPath = Gio.File.new_for_uri(import.meta.url).get_parent().get_parent().get_parent().get_path();
    try {
        await createClientConfigDiscovery({extensionPath}).run(providerId, {cancellable, localOutput, publicOnly});
        return readLocalConfig(localOutput).providers[providerId] ?? null;
    } catch (error) {
        throw Object.assign(new Error('OAuth client discovery did not complete'), {
            code: error.code === 'cancelled' ? 'cancelled' : 'oauth_client_import_failed',
        });
    } finally {
        const files = directory.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
        try {
            for (let file = files.next_file(null); file; file = files.next_file(null))
                directory.get_child(file.get_name()).delete(null);
        } finally {
            files.close(null);
            directory.delete(null);
        }
    }
}

export const CLIENT_CONFIG_DISCOVERY_TIMEOUT_MS = MAX_DISCOVERY_MS;
