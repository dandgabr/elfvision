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

function removeScratch(path) {
    // Python's fd-relative rmtree keeps deletion inside scratch even if a
    // terminating sandbox child is still changing the probe output tree.
    return Gio.Subprocess.new(['/usr/bin/python3', '-I', '-c',
        'import shutil,sys\nif not shutil.rmtree.avoids_symlink_attacks: sys.exit(1)\nshutil.rmtree(sys.argv[1])', path],
    Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE).wait_check_async(null);
}

function startDiscovery(argv, scratch) {
    const launcher = new Gio.SubprocessLauncher({
        flags: Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE,
    });
    launcher.setenv('TMPDIR', scratch, true);
    try {
        return launcher.spawnv(argv);
    } finally {
        launcher.close();
    }
}

/** Runs the existing, provider-scoped importer without exposing its output to the UI or logs. */
export function createClientConfigDiscovery({extensionPath, spawn = startDiscovery} = {}) {
    return {
        async run(providerId, {cancellable = new Gio.Cancellable(), localOutput, publicOnly = false} = {}) {
            if (!OAUTH_PROVIDERS.has(providerId))
                throw Object.assign(new Error('unsupported provider'), {code: 'unsupported'});
            if (discoveryRunning)
                throw Object.assign(new Error('discovery already running'), {code: 'busy'});
            discoveryRunning = true;
            const helper = GLib.build_filenamev([extensionPath, 'tools', 'import-client-ids.py']);
            let child;
            let scratch;
            let timeout = GLib.timeout_add(GLib.PRIORITY_DEFAULT, MAX_DISCOVERY_MS, () => {
                timeout = 0;
                child?.force_exit();
                return GLib.SOURCE_REMOVE;
            });
            let cancelHandler = 0;
            try {
                if (cancellable.is_cancelled())
                    throw new Error('cancelled');
                scratch = GLib.dir_make_tmp('elfvision-oauth-probe-XXXXXX');
                const args = localOutput ? [publicOnly ? '--public-only' : '--local-only', '--output', localOutput] : [];
                child = spawn(['python3', '-I', helper, ...args, providerId], scratch);
                cancelHandler = cancellable.connect(() => child.force_exit());
                await child.wait_check_async(cancellable);
                if (cancellable.is_cancelled())
                    throw new Error('cancelled');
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
                    if (scratch)
                        await removeScratch(scratch);
                } finally {
                    discoveryRunning = false;
                }
            }
        },
    };
}

export async function discoverOAuthClient(providerId, {cancellable, publicOnly} = {}) {
    const path = GLib.dir_make_tmp('elfvision-oauth-client-XXXXXX');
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
        await removeScratch(path);
    }
}

export const CLIENT_CONFIG_DISCOVERY_TIMEOUT_MS = MAX_DISCOVERY_MS;
