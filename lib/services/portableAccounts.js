import GLib from 'gi://GLib';

import {validateConnectors} from '../core/connectors.js';
import {providerMeta} from '../core/providerRegistry.js';
import {KEY_PATTERN} from '../core/commandCode.js';
import {encodeSecret} from '../oauth/secret.js';
import {openPortableProfile} from './portableProfile.js';
import {openCredentialStore} from './credentialStore.js';
import {getDisconnectGate} from './disconnectGate.js';
import {API_KEY, OAUTH_TOKENS, credentialAddress} from './secrets.js';
import {assertLegacyInactive} from './liveRuntime.js';
import {openRotationJournal} from './rotationJournal.js';

function problem(code) {
    return Object.assign(new Error(code), {code});
}

export async function editAccount(action, operand, options = {}) {
    const profile = options.profile ?? openPortableProfile();
    const lease = await profile.acquire();
    let gate;
    try {
        await (options.assertLegacyInactive ?? assertLegacyInactive)();
        if (action === 'add') {
            const meta = providerMeta(operand);
            if (!meta?.available)
                throw problem('unknown_provider');
            const config = await profile.initialize();
            const connector = {id: `${meta.id}--${GLib.uuid_string_random()}`, providerId: meta.id,
                label: options.label ?? meta.name, username: ''};
            validateConnectors([...config.connectors, connector]);
            await profile.update(current => ({...current, connectors: [...current.connectors, connector]}));
            return connector.id;
        }

        const config = await profile.load();
        const connector = config?.connectors.find(entry => entry.id === operand);
        if (!connector)
            throw problem('unknown_connector');
        if (action === 'pause' || action === 'resume') {
            const paused = config.paused.filter(id => id !== connector.id);
            if (action === 'pause')
                paused.push(connector.id);
            await profile.update(current => ({...current, paused}));
            return connector.id;
        }
        if (action === 'forget-origin') {
            if (!config.transfers[connector.id]?.published)
                throw problem('transfer_not_published');
            await profile.update(current => {
                const transfers = {...current.transfers};
                delete transfers[connector.id];
                return {...current, transfers};
            });
            return connector.id;
        }
        if (connector.credentialMode === 'harness')
            throw problem('borrowed_credential');
        const meta = providerMeta(connector.providerId);
        const kind = meta.auth === 'api-key' ? API_KEY : OAUTH_TOKENS;
        if (action === 'key' && (kind !== API_KEY || !KEY_PATTERN.test(options.key ?? '')))
            throw problem('invalid_key');
        if (action === 'connect' && (kind !== OAUTH_TOKENS || !options.login))
            throw problem('oauth_unavailable');
        if (action === 'connect' && meta.terms && !config.terms.includes(meta.id) && !options.acceptTerms)
            throw problem('terms_required');

        const address = credentialAddress(connector.id, kind);
        const store = await (options.openStore ?? openCredentialStore)();
        gate = (options.gateFactory ?? getDisconnectGate)();
        await gate.ready();
        const ticket = await gate.capture(connector.providerId);
        const bind = config.bindings[connector.id];
        const pendingMove = config.transfers[connector.id];
        if (action === 'move') {
            if (!bind)
                throw problem('credential_unbound');
            if (pendingMove?.published && bind.collection === options.collection)
                return connector.id;
            if (pendingMove && (pendingMove.published || pendingMove.target !== options.collection))
                throw problem('transfer_pending');
            if (bind.collection === options.collection)
                return connector.id;
            if (!(await store.collections()).includes(options.collection))
                throw problem('invalid_collection');
            const move = pendingMove ?? {id: GLib.uuid_string_random(), source: bind,
                target: options.collection, published: false};
            if (!pendingMove)
                await profile.update(current => ({...current, transfers: {...current.transfers, [connector.id]: move}}));
            const target = await gate.withCredentialWrite(connector.providerId, ticket,
                () => store.copy(address, move.source, move.target, move.id, `Elfvision ${meta.name}`));
            await profile.update(current => ({
                ...current,
                bindings: {...current.bindings, [connector.id]: target},
                transfers: {...current.transfers, [connector.id]: {...move, published: true}},
            }));
            return connector.id;
        }
        if (action === 'remove-origin') {
            if (!pendingMove?.published)
                throw problem('transfer_not_published');
            await gate.withCredentialWrite(connector.providerId, ticket,
                async () => {
                    if (!await store.read(address, bind))
                        throw problem('destination_unavailable');
                    await store.remove(address, pendingMove.source);
                }, {operation: 'delete'});
            await profile.update(current => {
                const transfers = {...current.transfers};
                delete transfers[connector.id];
                return {...current, transfers};
            });
            return connector.id;
        }
        if (action === 'cancel-move') {
            if (!pendingMove || pendingMove.published)
                throw problem('transfer_not_pending');
            await gate.withCredentialWrite(connector.providerId, ticket,
                () => store.cancelCopy(address, pendingMove.target, pendingMove.id), {operation: 'delete'});
            await profile.update(current => {
                const transfers = {...current.transfers};
                delete transfers[connector.id];
                return {...current, transfers};
            });
            return connector.id;
        }
        if (pendingMove)
            throw problem('transfer_pending');
        if (action === 'remove') {
            if (bind)
                await gate.withCredentialWrite(connector.providerId, ticket, () => store.remove(address, bind), {operation: 'delete'});
            else if (await store.read(address))
                throw problem('credential_unbound');
            await profile.update(current => {
                const bindings = {...current.bindings};
                delete bindings[connector.id];
                return {...current, bindings, connectors: current.connectors.filter(entry => entry.id !== connector.id),
                    paused: current.paused.filter(id => id !== connector.id), order: current.order.filter(id => id !== connector.id)};
            });
            return connector.id;
        }

        const tokens = action === 'connect' ? {...await options.login(meta), gen: GLib.uuid_string_random()} : null;
        const value = tokens ? encodeSecret(tokens) : options.key;
        const reference = await gate.withCredentialWrite(connector.providerId, ticket, async () => {
            if (bind) {
                const previous = await store.read(address, bind);
                if (!previous || !await store.replace(address, bind, previous.value, value))
                    throw problem('credential_missing');
                return bind;
            }
            return (await store.create(address, value, `Elfvision ${meta.name}`)).reference;
        });
        await profile.update(current => ({
            ...current,
            bindings: {...current.bindings, [connector.id]: reference},
            terms: tokens && meta.terms ? [...new Set([...current.terms, meta.id])] : current.terms,
        }));
        if (tokens) {
            const directory = GLib.build_filenamev([GLib.get_home_dir(), '.local', 'state', 'elfvision']);
            await openRotationJournal(directory, connector.id).acknowledgeReplacement(tokens);
        }
        return connector.id;
    } finally {
        try { await gate?.close(); } finally { lease.close(); }
    }
}
