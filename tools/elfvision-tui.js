/* global TextEncoder, TextDecoder, print */
import Gio from 'gi://Gio';
import GioUnix from 'gi://GioUnix';
import GLib from 'gi://GLib';
import GLibUnix from 'gi://GLibUnix';

import {openPortableMonitor} from '../lib/services/portableMonitor.js';
import {onTermination} from '../lib/services/termination.js';

Gio._promisify(Gio.InputStream.prototype, 'read_bytes_async', 'read_bytes_finish');

export function terminalCommand(command, capture = false) {
    const flags = Gio.SubprocessFlags.STDIN_INHERIT | (capture ? Gio.SubprocessFlags.STDOUT_PIPE : 0);
    const child = Gio.Subprocess.new(command, flags);
    const [, stdout] = child.communicate_utf8(null, null);
    return {success: child.get_successful(), stdout};
}

export function hasTerminal() {
    return terminalCommand(['/bin/sh', '-c', 'test -t 0 && test -t 1']).success;
}

export function restoreTerminal(settings) {
    if (!terminalCommand(['stty', settings.trim()]).success)
        throw new Error('Could not restore terminal settings');
}

function write(text) {
    const output = new GioUnix.OutputStream({fd: 1, close_fd: false});
    output.write_all(new TextEncoder().encode(text), null);
}

function terminalSize() {
    const measured = terminalCommand(['stty', 'size'], true);
    const [height, width] = (measured.stdout ?? '').trim().split(/\s+/).map(Number);
    return {height: height || 24, width: width || 80};
}

function display(snapshot, page, notice, {height, width}) {
    const controls = snapshot.mode === 'demo' ? 'r Refresh  j/k Scroll  q Quit' : 'r Refresh  q Quit  a Accounts  j/k Scroll';
    const lines = [`Elfvision · ${snapshot.mode}`, controls];
    if (notice)
        lines.push(notice);
    const latest = snapshot.alerts?.at(-1);
    if (latest && height > lines.length + 1)
        lines.push(`Alert: ${latest.level ?? latest.kind}${latest.connector ? ` · ${latest.connector}` : ''}`);
    const rows = snapshot.connectors;
    if (!rows.length)
        lines.push('No connectors.');
    else
        for (const connector of rows.slice(page)) {
            if (lines.length >= height)
                break;
            const fetched = Date.parse(connector.fetchedAt);
            const age = Number.isFinite(fetched) ? ` · ${Math.max(0, Math.floor((Date.now() - fetched) / 1000))}s old` : '';
            lines.push(`${connector.providerId} · ${connector.state} · ${connector.freshness}${age}`);
            for (const metric of connector.metrics) {
                if (lines.length >= height)
                    break;
                const value = metric.kind === 'percent' ? `${metric.percentUsed}%` : `${metric.amount} ${metric.currency ?? ''}`;
                lines.push(`  ${metric.window}: ${value}${metric.resetsAt ? ` · resets ${metric.resetsAt}` : ''}`);
            }
        }
    const visible = lines.slice(0, height).map(line => [...line].slice(0, Math.max(1, width - 1)).join(''));
    write(`\x1b[H\x1b[2J${visible.join('\r\n')}`);
}

async function connectMonitor(demo) {
    try {
        return await openPortableMonitor({demo});
    } catch (error) {
        if (error.code === 'busy') {
            const {busIdentity, getOwner, privateSessionBus, refreshThroughService, watchPortableMonitor} =
                await import('../lib/services/portableBus.js');
            const identity = await busIdentity(demo);
            if (!getOwner(privateSessionBus(), identity.name))
                throw error;
            let current = {mode: identity.mode, connectors: []};
            const listeners = new Set();
            const cancellable = new Gio.Cancellable();
            const watching = watchPortableMonitor(demo, {cancellable, observe(value) {
                current = value.error ? {...current, error: value.error} : value;
                listeners.forEach(listener => listener());
            }});
            watching.catch(() => {});
            return {
                snapshot: () => current,
                subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
                async refresh() {
                    const result = await refreshThroughService(demo);
                    if (!result || result.result === 'limited')
                        throw new Error('Refresh unavailable');
                },
                async close() { cancellable.cancel(); await watching; },
            };
        }
        if (demo || !['profile_missing', 'credential_unbound', 'unavailable', 'binding_changed', 'locked',
            'credential_missing', 'ambiguous', 'owner_changed'].includes(error.code))
            throw error;
        const {readLiveStatus} = await import('../lib/services/liveStatus.js');
        const cached = await readLiveStatus();
        return {snapshot: () => ({...cached, error: error.code}), subscribe: () => () => {},
            refresh: async () => { throw error; }, close: async () => {}};
    }
}

async function runView({demo}) {
    const initial = terminalCommand(['stty', '-g'], true);
    if (!initial.success)
        throw new Error('Could not read terminal settings');
    const monitor = await connectMonitor(demo);
    const input = new GioUnix.InputStream({fd: 0, close_fd: false});
    const cancel = new Gio.Cancellable();
    let page = 0;
    let notice = '';
    let signal = 0;
    let accounts = false;
    let inFlight = null;
    let active = false;
    let size = terminalSize();
    const render = () => {
        if (active) {
            const snapshot = monitor.snapshot();
            display(snapshot, page, notice || snapshot.error || '', size);
        }
    };
    const unsubscribe = monitor.subscribe(render);
    const unwatch = onTermination(value => { signal = value; cancel.cancel(); });
    const resize = GLibUnix.signal_add(GLib.PRIORITY_DEFAULT, 28, () => { // SIGWINCH on Linux.
        size = terminalSize();
        render();
        return GLib.SOURCE_CONTINUE;
    });
    const ageTick = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 15, () => {
        render();
        return GLib.SOURCE_CONTINUE;
    });
    try {
        if (!terminalCommand(['stty', '-icanon', '-echo', 'min', '1', 'time', '0']).success)
            throw new Error('Could not configure terminal');
        active = true;
        write('\x1b[?1049h\x1b[?25l');
        render();
        while (!cancel.is_cancelled()) {
            const bytes = await input.read_bytes_async(64, GLib.PRIORITY_DEFAULT, cancel);
            if (!bytes.get_size())
                break;
            const keys = new TextDecoder().decode(bytes.get_data());
            if (keys.includes('q'))
                break;
            if (!demo && keys.includes('a')) {
                accounts = true;
                break;
            }
            for (const key of keys) {
                if (key === 'j')
                    page = Math.min(page + 1, Math.max(0, monitor.snapshot().connectors.length - 1));
                if (key === 'k')
                    page = Math.max(0, page - 1);
                if (key === 'r' && !inFlight) {
                    notice = 'Refreshing…';
                    inFlight = monitor.refresh().then(() => { notice = ''; }, () => { notice = 'Refresh failed.'; })
                        .finally(() => { inFlight = null; render(); });
                }
            }
            render();
        }
    } catch (error) {
        if (!cancel.is_cancelled())
            throw error;
    } finally {
        active = false;
        unsubscribe();
        GLib.source_remove(resize);
        GLib.source_remove(ageTick);
        try {
            try {
                restoreTerminal(initial.stdout);
            } finally {
                write('\x1b[?25h\x1b[?1049l');
            }
        } finally {
            try { await monitor.close(); } finally { unwatch(); }
        }
    }
    return signal ? 128 + signal : accounts ? 'accounts' : 0;
}

async function accountMenu() {
    const {readInput, readKey, terminalLogin} = await import('./elfvision-accounts.js');
    const {editAccount, editPortableAlerts} = await import('../lib/services/portableAccounts.js');
    const {bindLiveCredential} = await import('../lib/services/liveRuntime.js');
    const {openPortableProfile} = await import('../lib/services/portableProfile.js');
    const config = await openPortableProfile().load();
    const connectors = config?.connectors ?? [];
    print('Accounts and alerts');
    print('alerts | alerts {session|week|month|credits} {on|off|CRITICAL WARNING|CRITICAL off}');
    print('alerts {connection|notifications} on|off | alerts hysteresis 1..20');
    connectors.forEach((entry, index) => print(`  ${index + 1}. ${entry.label || entry.providerId} (${entry.providerId})`));
    print('add PROVIDER | bind N | key N | connect N | pause N | resume N');
    print('vaults | move N COLLECTION | cancel-move N confirm | remove-origin N confirm | remove N confirm');
    const cancellable = new Gio.Cancellable();
    const unwatch = onTermination(() => cancellable.cancel());
    try {
        const [action, operand, confirmation, ...rest] = (await readInput(128, cancellable)).trim().split(/\s+/);
        if (action === 'alerts') {
            if (operand)
                await editPortableAlerts([operand, confirmation, ...rest].filter(Boolean).join(' '));
            const updated = await openPortableProfile().load();
            if (!updated) {
                print('Create or migrate a Live profile first.');
            } else {
                for (const [type, rule] of Object.entries(updated.alertRules.thresholds)) {
                    print(`${type}: ${rule.enabled ? `${rule.percent}% critical` : 'off'}` +
                        (rule.enabled && rule.warningEnabled ? `, ${rule.warningPercent}% warning` : ''));
                }
                print(`Connection: ${updated.alertRules.connection ? 'on' : 'off'} · Alerts: ${updated.terminalAlerts ? 'on' : 'off'}` +
                    ` · Hysteresis: ${updated.alertRules.hysteresis}%`);
            }
            print('Press Enter to return.');
            await readInput(128, cancellable);
            return;
        }
        if (action === 'add') {
            await editAccount('add', operand);
            return;
        }
        if (action === 'vaults') {
            const {openCredentialStore} = await import('../lib/services/credentialStore.js');
            const collections = await (await openCredentialStore()).collections();
            for (const collection of collections)
                print(collection);
            print('Press Enter to return.');
            await readInput(128, cancellable);
            return;
        }
        const connector = connectors[Number(operand) - 1];
        if (!connector)
            return;
        if (action === 'bind')
            await bindLiveCredential(connector.id);
        else if (action === 'key')
            await editAccount(action, connector.id, {key: await readKey()});
        else if (action === 'connect')
            await editAccount(action, connector.id, {login: terminalLogin, acceptTerms: confirmation === 'accept'});
        else if (action === 'move')
            await editAccount(action, connector.id, {collection: confirmation});
        else if (['pause', 'resume'].includes(action) ||
            (['remove', 'cancel-move', 'remove-origin'].includes(action) && confirmation === 'confirm'))
            await editAccount(action, connector.id);
    } catch (error) {
        if (error.code === 'terms_required') {
            print('Unofficial access may violate provider terms and risk account suspension. If you accept, return to Accounts and enter connect N accept.');
            print('Press Enter to return.');
            await readInput(128, cancellable).catch(() => {});
        } else if (!cancellable.is_cancelled()) {
            print(`Action failed (${error.code ?? 'unavailable'}). Stop the service before editing a busy profile.`);
            print('Press Enter to return.');
            await readInput(128, cancellable).catch(() => {});
        }
    } finally {
        unwatch();
    }
    return cancellable.is_cancelled() ? 'quit' : undefined;
}

export async function runTui(options) {
    let status;
    do {
        status = await runView(options);
        if (status === 'accounts' && await accountMenu() === 'quit')
            return 0;
    } while (status === 'accounts');
    return status;
}
