// Provider credentials in the keyring (docs/adr/0003), through libsecret.
// Nothing is kept in GSettings, in a file or in a log; when the keyring is
// locked or missing the calls fail and the caller reports `auth_required`.

import Secret from 'gi://Secret';
import {pruneConnectorCache} from './connectorCache.js';
import {providerIdForConnector} from '../core/connectors.js';
import {getDisconnectGate} from './disconnectGate.js';
import {decodeSecret} from '../oauth/secret.js';
import {diag} from './diagnostics.js';

const SCHEMA = new Secret.Schema('org.gnome.shell.extensions.gnome-ai-quota', Secret.SchemaFlags.NONE, {
    provider: Secret.SchemaAttributeType.STRING,
    kind: Secret.SchemaAttributeType.STRING,
});

/** The kinds of secret: an API key, or the JSON of an OAuth token pair. */
export const API_KEY = 'api-key';
export const OAUTH_TOKENS = 'oauth-token';

const CONNECTOR_SCHEMA = new Secret.Schema('org.gnome.shell.extensions.gnome-ai-quota.connector', Secret.SchemaFlags.NONE, {
    provider: Secret.SchemaAttributeType.STRING, connector: Secret.SchemaAttributeType.STRING, kind: Secret.SchemaAttributeType.STRING,
});
export function credentialAddress(connector, kind, {includeRetired = false} = {}) {
    const provider = providerIdForConnector(connector, {includeRetired});
    if (!provider || ![API_KEY, OAUTH_TOKENS].includes(kind)) throw new Error('invalid credential identity');
    return !connector.includes('--') ? {schema: SCHEMA, attributes: {provider: connector, kind}}
        : {schema: CONNECTOR_SCHEMA, attributes: {provider, connector, kind}};
}


/**
 * The error a failed keyring call rejects with. The cause is logged as a class (never the message,
 * which can name an attribute or a label): the callers keep seeing the same fixed text.
 */
function keyringFailure(op, error, cause = null, message = 'the keyring is not available') {
    let kind = cause;
    if (!kind) {
        try {
            if (error?.matches?.(Secret.Error, Secret.Error.IS_LOCKED)) kind = 'locked';
            else if (error?.domain !== undefined && error?.code !== undefined) kind = 'unavailable';
        } catch (_error) { /* an unknown error stays "other" */ }
    }
    diag.log('keyring.failed', {op, cause: kind ?? 'other'});
    return new Error(message);
}

function wrap(start) {
    return new Promise((resolve, reject) => {
        try {
            start(resolve, reject);
        } catch (error) {
            reject(error);
        }
    });
}

/** Credential mutation policy over a coordinated gate and injected keyring operations. */
export function createCredentialMutator({gate, getGate, lookup, store, erase}) {
    return {
        storeSecret(provider, kind, value, label, {gate: capturedGate, ticket, expected} = {}) {
            return (capturedGate ?? gate ?? getGate()).withCredentialWrite(providerIdForConnector(provider) ?? provider, ticket, async () => {
                if (expected) {
                    const current = decodeSecret(await lookup(provider, kind, {interactive: false}));
                    if (!current || current.gen !== expected.gen || current.refresh !== expected.refresh) return false;
                }
                await store(provider, kind, value, label);
                return true;
            });
        },
        clearSecret(provider, kind, {gate: capturedGate, ticket} = {}) {
            return (capturedGate ?? gate ?? getGate()).withCredentialWrite(providerIdForConnector(provider) ?? provider, ticket, async () => {
                if (!await erase(provider, kind)) throw new Error('the keyring did not remove the credential');
            }, {operation: 'delete'});
        },
    };
}
// Resolve the default lazily: an accepted rotation retains its retiring facade.
const mutations = createCredentialMutator({getGate: getDisconnectGate, lookup: lookupSecret, store: writeSecret, erase: eraseCredential});

/** Store a secret; conditional OAuth replacement compares under the provider lease. */
export function storeSecret(provider, kind, value, label, options = {}) {
    return mutations.storeSecret(provider, kind, value, label, options);
}
function writeSecret(provider, kind, value, label) {
    const {schema, attributes} = credentialAddress(provider, kind);
    return wrap((resolve, reject) => {
        Secret.password_store(schema, attributes, Secret.COLLECTION_DEFAULT, label, value, null, (_source, result) => {
            try {
                if (!Secret.password_store_finish(result)) throw new Error('refused');
                resolve();
            } catch (error) {
                reject(keyringFailure('store', null, 'denied', 'the keyring refused the secret'));
            }
        });
    });
}

/**
 * @param {string} provider
 * @param {string} kind
 * @param {{interactive?: boolean}} [options] - the shell passes `interactive: false`: a
 *   locked keyring then fails at once instead of asking the user to unlock it from
 *   inside the shell
 * @returns {Promise<?string>} the secret, or null when none is stored
 */
export function lookupSecret(provider, kind, {interactive = true} = {}) {
    const {schema, attributes} = credentialAddress(provider, kind);
    if (!interactive)
        return lookupWithoutUnlocking(provider, kind);
    return wrap((resolve, reject) => {
        Secret.password_lookup(schema, attributes, null, (_source, result) => {
            try {
                resolve(Secret.password_lookup_finish(result));
            } catch (error) {
                reject(keyringFailure('lookup', error));
            }
        });
    });
}

const invalidatedServices = new WeakSet();

function lookupWithoutUnlocking(provider, kind, retried = false) {
    const {schema, attributes} = credentialAddress(provider, kind);
    return wrap((resolve, reject) => {
        Secret.Service.get(Secret.ServiceFlags.NONE, null, (_source, serviceResult) => {
            let service;
            try {
                service = Secret.Service.get_finish(serviceResult);
            } catch (error) {
                reject(keyringFailure('lookup', error));
                return;
            }
            // LOAD_SECRETS without UNLOCK: a locked item is found but has no secret.
            service.search(schema, attributes, Secret.SearchFlags.LOAD_SECRETS, null, (_s, searchResult) => {
                try {
                    const [item] = service.search_finish(searchResult);
                    if (!item) {
                        resolve(null);
                        return;
                    }
                    const value = item.get_secret();
                    if (!value) {
                        if (!item.get_locked() && !retried) {
                            // ponytail: one retry for an invalid session; repeated failures stay unavailable.
                            Secret.Service.get(Secret.ServiceFlags.NONE, null, (_source, result) => {
                                try {
                                    const current = Secret.Service.get_finish(result);
                                    if (current === service && !invalidatedServices.has(service)) {
                                        invalidatedServices.add(service);
                                        Secret.Service.disconnect();
                                    }
                                    lookupWithoutUnlocking(provider, kind, true).then(resolve, reject);
                                } catch (error) {
                                    reject(keyringFailure('lookup', error));
                                }
                            });
                            return;
                        }
                        const locked = item.get_locked();
                        reject(keyringFailure('lookup', null, locked ? 'locked' : 'unavailable', locked ? 'the keyring is locked' : 'the keyring is not available'));
                        return;
                    }
                    resolve(value.get_text());
                } catch (error) {
                    reject(keyringFailure('lookup', error));
                }
            });
        });
    });
}

/** Delete a stored secret; deleting one that is not there is not an error. */
export async function clearSecret(provider, kind, options = {}) {
    const {requireParticipatingShell} = await import('./disconnectAll.js');
    const gate = options.gate ?? getDisconnectGate();
    await requireParticipatingShell(gate);
    const providerId = providerIdForConnector(provider);
    if (!providerId) throw new Error('invalid credential identity');
    return gate.disconnect({removeCredential: eraseCredential, removeFile: name => pruneConnectorCache(provider, name), clearStatus: async () => {}},
        {target: {id: provider, provider: providerId, kind}}).then(result => {
        if (result.phase !== 'complete') throw new Error('the keyring did not remove the credential');
    });
}

/** Exact deletion for the disconnect transaction, whose issued lease is already durable. */
export async function eraseCredential(provider, kind) {
    const {schema, attributes} = credentialAddress(provider, kind, {includeRetired: true});
    await wrap((resolve, reject) => {
        Secret.password_clear(schema, attributes, null, (_source, result) => {
            try {
                Secret.password_clear_finish(result);
                resolve();
            } catch (error) {
                reject(keyringFailure('clear', error));
            }
        });
    });
    return (await credentialPresence(provider, kind, {includeRetired: true})) === 'absent';
}

/** Presence only, including locked items; never load or unlock a credential. */
export function credentialPresence(provider, kind, options) {
    const {schema, attributes} = credentialAddress(provider, kind, options);
    return wrap((resolve, reject) => {
        Secret.Service.get(Secret.ServiceFlags.NONE, null, (_source, result) => {
            let service;
            try { service = Secret.Service.get_finish(result); } catch (_error) { reject(keyringFailure('search', _error)); return; }
            service.search(schema, attributes, Secret.SearchFlags.ALL, null, (_source, result) => {
                try {
                    const items = service.search_finish(result);
                    resolve(items.length === 0 ? 'absent' : items.some(item => item.get_locked()) ? 'locked' : 'present');
                } catch (_error) { reject(keyringFailure('search', _error)); }
            });
        });
    });
}

/** Disconnect-all covers extension-owned connector items even when their registry was lost.
 * Schema name participates in matching, so a legacy subset cannot erase connector items.
 */
export async function eraseProviderCredentials(provider, kind) {
    if (providerIdForConnector(provider, {includeRetired: true}) !== provider || ![API_KEY, OAUTH_TOKENS].includes(kind)) throw new Error('invalid provider credential scope');
    const legacyAbsent = await eraseCredential(provider, kind);
    const connectorItemsLeft = () => wrap((resolve, reject) => {
        Secret.Service.get(Secret.ServiceFlags.NONE, null, (_source, result) => {
            let service;
            try { service = Secret.Service.get_finish(result); }
            catch (_error) { reject(keyringFailure('clear', _error)); return; }
            service.search(CONNECTOR_SCHEMA, {provider, kind}, Secret.SearchFlags.ALL, null, (_source, found) => {
                try { resolve(service.search_finish(found).length); }
                catch (_error) { reject(keyringFailure('clear', _error)); }
            });
        });
    });
    // libsecret removes only one matching item per call, and several connectors of one
    // provider can hold a credential, so clear until none is left (bounded).
    let connectorAbsent = false;
    for (let pass = 0; pass < 64 && !connectorAbsent; pass++) {
        await wrap((resolve, reject) => {
            Secret.password_clear(CONNECTOR_SCHEMA, {provider, kind}, null, (_source, result) => {
                try { Secret.password_clear_finish(result); resolve(); }
                catch (_error) { reject(keyringFailure('clear', _error)); }
            });
        });
        connectorAbsent = await connectorItemsLeft() === 0;
    }
    return legacyAbsent && connectorAbsent;
}

/** Explicit recovery only: metadata search without LOAD_SECRETS, UNLOCK or get_secret. */
export function enumerateConnectorIdentities() {
    return wrap((resolve, reject) => {
        Secret.Service.get(Secret.ServiceFlags.NONE, null, (_source, result) => {
            let service;
            try { service = Secret.Service.get_finish(result); }
            catch (_error) { reject(keyringFailure('enumerate', _error)); return; }
            const search = schema => new Promise((done, fail) => {
                service.search(schema, {}, Secret.SearchFlags.ALL, null, (_source, found) => {
                    try { done(service.search_finish(found).map(item => item.get_attributes())); }
                    catch (_error) { fail(keyringFailure('enumerate', _error)); }
                });
            });
            Promise.all([search(CONNECTOR_SCHEMA), search(SCHEMA)]).then(([connectors, legacy]) => {
                const entries = [];
                for (const attrs of [...connectors, ...legacy.map(attrs => ({...attrs, connector: attrs.provider}))]) {
                    if (providerIdForConnector(attrs.connector) === attrs.provider && [API_KEY, OAUTH_TOKENS].includes(attrs.kind) && !entries.some(entry => entry.id === attrs.connector))
                        entries.push({id: attrs.connector, providerId: attrs.provider});
                }
                resolve(entries);
            }).catch(() => reject(keyringFailure('enumerate', null)));
        });
    });
}
