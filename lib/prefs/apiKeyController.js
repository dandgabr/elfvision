// The state and the actions of one API-key provider's account in the preferences process
// (docs/adr/0009, 0010): whether the keyring holds a key, saving one and removing it. It draws
// nothing; the Accounts page and the first-use assistant are views over it. The key is checked and
// stored and then forgotten: it is never kept here, never logged and never part of a message.

import {KEY_PATTERN} from '../core/commandCode.js';
import {API_KEY, clearSecret, lookupSecret, storeSecret} from '../services/secrets.js';
import {announceChange} from './status.js';
import {getDisconnectGate} from '../services/disconnectGate.js';

/**
 * @param {object} options
 * @param {import('../providers/registry.js').ProviderMeta} options.meta
 * @param {Gio.Settings} options.settings
 * @param {(msgid: string) => string} options.gettext
 * @param {(text: string) => void} [options.toast]
 * @param {object} [options.deps] - replacements for everything that touches the system
 */
export function createApiKeyController({meta, connectorId = meta.id, settings, gettext: _, toast = () => {},
    getCredentialMode = () => 'extension', deps = {}}) {
    const d = {lookupSecret, storeSecret, clearSecret, announceChange, ...deps};
    const gate = Object.hasOwn(deps, 'gate') ? deps.gate : getDisconnectGate();
    const listeners = new Set();
    const state = {hasKey: null, keyringDown: false, saving: false, lastFailure: ''};   // hasKey is null until the keyring answered
    let disposed = false;
    let refreshGeneration = 0;

    const emit = () => {
        if (disposed)
            return;
        for (const listener of [...listeners])
            listener();
    };
    const say = title => {
        if (!disposed)
            toast(title);
    };

    const unguard = gate?.registerCanceller(() => { refreshGeneration++; state.hasKey = null; emit(); });

    const unsubscribeGate = gate?.subscribe(() => emit());

    function refresh() {
        if (disposed)
            return Promise.resolve();
        const generation = ++refreshGeneration;
        if (getCredentialMode() === 'harness') {
            state.hasKey = false;
            state.keyringDown = false;
            emit();
            return Promise.resolve();
        }
        return (gate ? (async () => {
            const ticket = await gate.capture(meta.id);
            const value = await d.lookupSecret(connectorId, API_KEY); await gate.assertCurrent(ticket); return value;
        })() : d.lookupSecret(connectorId, API_KEY)).then(key => {
            if (disposed || generation !== refreshGeneration)
                return;
            state.hasKey = !!key;
            state.keyringDown = false;
        }).catch(error => {
            if (disposed || generation !== refreshGeneration)
                return;
            state.hasKey = gate?.isBlocked(meta.id) || ['blocked', 'stale'].includes(error.code) ? null : false;
            state.keyringDown = true;
        }).finally(emit);
    }

    return {
        snapshot() {
            return {...state, blocked: gate?.isBlocked(meta.id) ?? false, result: settings.get_value('account-status').deepUnpack()[connectorId]};
        },

        subscribe(fn) {
            listeners.add(fn);
            return () => listeners.delete(fn);
        },

        refresh,

        /**
         * Check, store and forget the key the user typed.
         *
         * @returns {Promise<'saved'|'invalid'|'keyring'>}
         */
        async save(text) {
            if (getCredentialMode() === 'harness') return 'keyring';
            const key = String(text).trim();
            if (!KEY_PATTERN.test(key)) {
                say(_('That does not look like an API key.'));
                return 'invalid';
            }
            state.saving = true;
            emit();
            try {
                const ticket = gate ? await gate.capture(meta.id) : null;
                if (disposed) return 'keyring';
                await d.storeSecret(connectorId, API_KEY, key, `${meta.name} API key`, {ticket});
                if (gate) await gate.assertCurrent(ticket);
            } catch (_error) {
                state.lastFailure = _('The keyring did not accept the key.');
                say(state.lastFailure);
                return 'keyring';
            } finally {
                state.saving = false;
                refresh();
            }
            state.lastFailure = '';
            emit();
            say(_('Key saved. Checking…'));
            try {
                // The running extension watches this and asks the provider again.
                d.announceChange(settings, connectorId);
            } catch (_error) {
                // The key is stored; the extension asks again on its next poll.
            }
            return 'saved';
        },

        /** Delete the key (the view has already asked). */
        async remove() {
            try {
                // Deletion is a durable scoped transaction, including retries while writes are blocked.
                await d.clearSecret(connectorId, API_KEY, {gate});
                state.lastFailure = '';
                d.announceChange(settings, connectorId);
                return true;
            } catch (error) {
                say(error.code === 'unfinished-connector-removal'
                    ? _('Finish removing the previous connector first, or explicitly delete all connectors.')
                    : _('The keyring is not available.'));
                return false;
            } finally {
                refresh();
            }
        },

        dispose() {
            disposed = true;
            unguard?.();
            unsubscribeGate?.();
            listeners.clear();
        },
    };
}

/** The words that say how a key is doing. */
export function apiKeySubtitle(state, _) {
    if (state.blocked) return _('Account changes are blocked while local disconnection is incomplete.');
    if (state.lastFailure)
        return state.lastFailure;
    if (state.keyringDown)
        return _('No keyring found. Unlock it in Passwords and Keys, or install a Secret Service provider.');
    if (state.hasKey === null)
        return _('Checking the keyring…');
    if (!state.hasKey)
        return _('No key yet. Paste one in the field below.');
    return {
        ok: _('Key accepted.'),
        rejected: _('The server rejected this key.'),
        reporting_permission: _('Key saved. This key cannot read organization costs.'),
        keyring: _('Key saved. The keyring is locked, so it was not checked.'),
        unreachable: _('Key saved. Could not reach the server.'),
        changed: _('Key saved. The service replied in an unexpected way.'),
    }[state.result] ?? _('Key saved. Not checked yet.');
}
