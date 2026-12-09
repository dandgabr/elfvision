/* global ARGV, print, printerr */
import System from 'system';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {runDemoCommand} from '../lib/services/demoRuntime.js';

const usage = 'Usage: elfvision [--demo] {status|refresh} [--json]\n' +
    '       elfvision [--demo] {tui|serve|watch}\n' +
    '       elfvision {configure-service|session-service}\n' +
    '       elfvision migrate --legacy-disabled [--json]\n' +
    '       elfvision bind CONNECTOR [COLLECTION] [--json]\n' +
    '       elfvision vaults | elfvision move CONNECTOR COLLECTION | elfvision {cancel-move|remove-origin|forget-origin} CONNECTOR\n' +
    '       elfvision {add|pause|resume|remove|key|connect} ID [--stdin|--accept-provider-terms] [--json]';

function failure(json, status, error, message) {
    if (json)
        print(JSON.stringify({schemaVersion: 1, error}));
    printerr(message);
    return status;
}

async function main(args) {
    if (args.length === 1 && ['--help', '-h'].includes(args[0])) {
        print(usage);
        return 0;
    }

    const commands = args.filter(value => !value.startsWith('--'));
    const options = args.filter(value => value.startsWith('--'));
    const [command, operand] = commands;
    const json = options.includes('--json');
    const demo = options.includes('--demo');
    const confirmed = options.includes('--legacy-disabled');
    const once = options.includes('--once');
    const account = ['add', 'pause', 'resume', 'remove', 'key', 'connect', 'move', 'cancel-move', 'remove-origin', 'forget-origin'].includes(command);
    const stdin = options.includes('--stdin');
    const terms = options.includes('--accept-provider-terms');
    const usageValid = (!once || command === 'watch') && (!stdin || command === 'key') &&
        (!terms || command === 'connect') && options.length === new Set(options).size &&
        options.every(value => ['--demo', '--json', '--legacy-disabled', '--once', '--stdin', '--accept-provider-terms'].includes(value)) &&
        ((['status', 'refresh'].includes(command) && commands.length === 1 && !confirmed) ||
         (command === 'migrate' && commands.length === 1 && confirmed && !demo) ||
         ((command === 'bind' ? [2, 3].includes(commands.length) : account && commands.length === (command === 'move' ? 3 : 2)) && !confirmed && !demo &&
            (!json || (command !== 'connect' && (command !== 'key' || stdin)))) ||
         (['tui', 'serve', 'watch'].includes(command) && commands.length === 1 && !json && !confirmed) ||
         (['configure-service', 'session-service'].includes(command) && commands.length === 1 && options.length === 0) ||
         (command === 'vaults' && commands.length === 1 && !demo && !confirmed));
    if (!usageValid)
        return failure(options.includes('--json'), 2, 'invalid_usage', usage);

    try {
        if (command === 'vaults') {
            const {openCredentialStore} = await import('../lib/services/credentialStore.js');
            const collections = await (await openCredentialStore()).collections();
            print(json ? JSON.stringify({schemaVersion: 1, collections}) : collections.join('\n'));
            return 0;
        }
        if (account) {
            const {editAccount} = await import('../lib/services/portableAccounts.js');
            const options = {acceptTerms: terms, collection: commands[2]};
            if (command === 'key' || command === 'connect') {
                const {readKey, terminalLogin} = await import('./elfvision-accounts.js');
                if (command === 'key')
                    options.key = await readKey({stdin});
                else
                    options.login = terminalLogin;
            }
            const id = await editAccount(command, operand, options);
            print(json ? JSON.stringify({schemaVersion: 1, connector: id, result: command}) : id);
            return 0;
        }
        if (['serve', 'configure-service', 'session-service'].includes(command)) {
            const {serveConfiguration} = await import('../lib/services/configurationHost.js');
            await serveConfiguration({initialMode: command === 'serve' ? (demo ? 'demo' : 'live') : null,
                sessionStartup: command === 'session-service'});
            return 0;
        }
        if (command === 'watch') {
            const {watchPortableMonitor} = await import('../lib/services/portableBus.js');
            let exit = 0;
            await watchPortableMonitor(demo, {once, observe(snapshot) {
                print(JSON.stringify(snapshot));
                exit = snapshot.error ? 1 : 0;
            }});
            return exit;
        }
        if (command === 'tui') {
            const {hasTerminal, runTui} = await import('./elfvision-tui.js');
            if (!hasTerminal())
                return failure(false, 2, 'terminal_required', 'A terminal is required. Use status or refresh in a pipe.');
            return await runTui({demo});
        }
        if (command === 'migrate' || command === 'bind') {
            const {migrateLiveProfile, bindLiveCredential} = await import('../lib/services/liveRuntime.js');
            const schemaDir = Gio.File.new_for_uri(import.meta.url).get_parent().get_parent().get_child('schemas').get_path();
            const result = command === 'migrate' ? await migrateLiveProfile(schemaDir) : await bindLiveCredential(operand, commands[2]);
            if (json)
                print(JSON.stringify({schemaVersion: 1, profile: result.id, result: command === 'migrate' ? 'migrated' : 'bound'}));
            else
                print(command === 'migrate' ? 'Profile migrated. Bind existing credentials before refreshing.' : 'Credential bound.');
            return 0;
        }

        if (command === 'refresh' && GLib.getenv('DBUS_SESSION_BUS_ADDRESS')) {
            const {refreshThroughService} = await import('../lib/services/portableBus.js');
            const receipt = await refreshThroughService(demo);
            if (receipt) {
                print(json ? JSON.stringify({schemaVersion: 1, ...receipt}) : `Refresh: ${receipt.result}`);
                return receipt.result === 'limited' ? 5 : 0;
            }
        }

        const snapshot = demo ? await runDemoCommand(command) : command === 'status'
            ? await (await import('../lib/services/liveStatus.js')).readLiveStatus()
            : await (await import('../lib/services/liveRuntime.js')).runLiveCommand(command);
        if (json)
            print(JSON.stringify(snapshot));
        else if (snapshot.connectors.length === 0)
            print(demo ? 'No cached demo usage. Run elfvision --demo refresh.' : 'No cached live usage.');
        else
            for (const row of snapshot.connectors) {
                const values = row.metrics.map(metric => {
                    if (metric.kind === 'percent')
                        return `${metric.window}: ${metric.percentUsed}%`;
                    return `${metric.amount} ${metric.currency}`;
                });
                print(`${row.providerId}: ${row.state} (${row.freshness}) ${values.join(', ')}`.trimEnd());
            }
        if (command === 'refresh' && snapshot.connectors.some(row => !['ok', 'paused'].includes(row.state)))
            return snapshot.connectors.some(row => row.credentialState) ? 4 : 1;
        return 0;
    } catch (error) {
        if (error.code === 'interrupted')
            return failure(json, 128 + error.signal, error.code, 'Refresh interrupted.');
        if (error.code === 'busy')
            return failure(json, 3, 'profile_busy', 'The profile is busy.');
        if (['unavailable', 'locked', 'binding_changed', 'owner_changed', 'ambiguous',
            'credential_unbound', 'credential_missing'].includes(error.code))
            return failure(json, 4, error.code, 'The credential is unavailable. Check the vault and connector binding.');
        if (error.code === 'legacy_active')
            return failure(json, 1, error.code, 'Disable the legacy GNOME extension before using Live.');
        if (['orphaned-delete', 'orphaned-write'].includes(error.code))
            return failure(json, 1, error.code, 'A previous credential write was interrupted. Reboot before retrying the credential operation.');
        if (error.code === 'destination_unavailable')
            return failure(json, 4, error.code, 'The destination credential is unavailable. The source was retained.');
        if (error.code === 'snapshot_too_large')
            return failure(json, 1, error.code, 'The snapshot exceeds the public size limit.');
        if (error.code === 'transfer_pending')
            return failure(json, 1, error.code, 'Finish the same transfer or remove its old credential before proceeding.');
        if (error.code === 'profile_missing')
            return failure(json, 1, error.code, 'No Live profile exists. Migrate your existing profile first.');
        if (error.code === 'terms_required')
            return failure(json, 2, error.code, 'Unofficial access may violate provider terms and risk account suspension. If you accept, repeat with --accept-provider-terms.');
        if (error.code === 'oauth_config_missing')
            return failure(json, 4, error.code, 'Configure the provider OAuth client before connecting.');
        if (['invalid_input', 'invalid_key', 'unknown_provider', 'terminal_required'].includes(error.code))
            return failure(json, 2, error.code, 'Invalid account or terminal input.');
        if (error.code === 'unknown_connector')
            return failure(json, 2, error.code, 'No matching connector with a managed credential.');
        return failure(json, 1, demo ? 'demo_failed' : 'live_failed', 'Could not read or update usage.');
    }
}

// A long-lived top-level await keeps GJS iterating its module context actively.
// Use a blocking main loop so the service and terminal can sleep between events.
const loop = new GLib.MainLoop(null, false);
let status = 1;
main(ARGV).then(result => { status = result; }, () => {
    printerr('Elfvision failed.');
}).finally(() => loop.quit());
loop.run();
System.exit(status);
