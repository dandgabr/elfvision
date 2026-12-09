// Secret values travel through libsecret's negotiated session. Address item calls to the
// unique D-Bus owner so replacement of the well-known service cannot redirect a mutation.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Secret from 'gi://Secret';

const serviceName = 'org.freedesktop.secrets';
const root = '/org/freedesktop/secrets';
const itemInterface = 'org.freedesktop.Secret.Item';
const collectionInterface = 'org.freedesktop.Secret.Collection';
const serviceInterface = 'org.freedesktop.Secret.Service';
const propertiesInterface = 'org.freedesktop.DBus.Properties';
const daemon = 'org.freedesktop.DBus';

function failure(code) {
    return Object.assign(new Error(`Credential store: ${code}`), {code});
}

const finish = (start, complete) => new Promise((resolve, reject) => {
    start((source, result) => {
        try { resolve(complete(source, result)); } catch (error) { reject(error); }
    });
});

function referenceFor(path) {
    return {backend: 'secret-service', collection: path.slice(0, path.lastIndexOf('/')), item: path};
}

function matchesReference(path, reference, allowNewItemPath) {
    const candidate = referenceFor(path);
    return reference.backend === candidate.backend && reference.collection === candidate.collection &&
        (allowNewItemPath || reference.item === candidate.item);
}
const markerAttribute = 'elfvision:binding-id';
const validMarker = value => typeof value === 'string' &&
    /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);

/** Call mutators under the profile lease. A store instance never follows owner changes. */
export async function openCredentialStore(bus = null) {
    if (!bus) {
        if (!GLib.getenv('DBUS_SESSION_BUS_ADDRESS'))
            throw failure('unavailable');
        bus = Gio.DBus.session;
    }
    async function call(destination, path, iface, method, parameters, signature) {
        try {
            return await finish(callback => bus.call(destination, path, iface, method, parameters,
                new GLib.VariantType(signature), Gio.DBusCallFlags.NO_AUTO_START, 5000, null, callback),
            (source, result) => source.call_finish(result));
        } catch (error) {
            const remote = Gio.DBusError.get_remote_error(error);
            throw failure(remote === 'org.freedesktop.Secret.Error.IsLocked' ? 'locked' : 'unavailable');
        }
    }

    async function getOwner() {
        const response = await call(daemon, '/org/freedesktop/DBus', daemon, 'GetNameOwner',
            new GLib.Variant('(s)', [serviceName]), '(s)');
        return response.deep_unpack()[0];
    }

    const owner = await getOwner();
    const busId = bus.get_guid();
    const service = await finish(callback => Secret.Service.open(Secret.Service.$gtype, serviceName,
        Secret.ServiceFlags.OPEN_SESSION, null, callback), (_source, result) => Secret.Service.open_finish(result))
        .catch(() => { throw failure('unavailable'); });
    const session = service.get_session_dbus_path();
    if (!session || service.get_name_owner() !== owner || service.get_connection().get_guid() !== busId)
        throw failure('owner_changed');

    async function assertCurrent() {
        if (await getOwner() !== owner)
            throw failure('owner_changed');
    }

    await assertCurrent();
    const invoke = (path, iface, method, parameters, reply) => call(owner, path, iface, method, parameters, reply);
    const boundReference = (path, bindingId) => ({...referenceFor(path), busId, owner,
        ...(validMarker(bindingId) ? {bindingId} : {})});
    const attributesFor = ({schema, attributes}) => ({...attributes, 'xdg:schema': schema.name});

    async function find(address, reference, collection = null) {
        await assertCurrent();
        const marker = validMarker(reference?.bindingId) ? reference.bindingId : null;
        const changedSession = reference && (reference.busId !== busId || reference.owner !== owner);
        if (changedSession && !marker)
            throw failure('binding_changed');
        const result = await invoke(root, serviceInterface, 'SearchItems',
            new GLib.Variant('(a{ss})', [{...attributesFor(address), ...(marker ? {[markerAttribute]: marker} : {})}]), '(aoao)');
        await assertCurrent();
        const [unlocked, locked] = result.deep_unpack();
        const all = [...new Set([...unlocked, ...locked])];
        if (marker && all.length > 1)
            throw failure('ambiguous');
        // A vault can expose the same marked item at a new path after reconnecting.
        const allowNewItemPath = Boolean(marker && changedSession);
        const paths = all.filter(path => (!reference || matchesReference(path, reference, allowNewItemPath)) &&
            (!collection || referenceFor(path).collection === collection));
        if (paths.length > 1)
            throw failure('ambiguous');
        const [path] = paths;
        if (locked.includes(path))
            throw failure('locked');
        if (!path && changedSession)
            throw failure('binding_changed');
        return path ?? null;
    }

    async function pathsFor(attributes) {
        const result = await invoke(root, serviceInterface, 'SearchItems',
            new GLib.Variant('(a{ss})', [attributes]), '(aoao)');
        const [unlocked, locked] = result.deep_unpack();
        return [...new Set([...unlocked, ...locked])];
    }

    async function readItem(path) {
        const response = await invoke(path, itemInterface, 'GetSecret', new GLib.Variant('(o)', [session]), '((oayays))');
        await assertCurrent();
        const value = service.decode_dbus_secret(response.get_child_value(0));
        if (!value)
            throw failure('unavailable');
        return value.get_text();
    }

    function encode(value) {
        const encoded = service.encode_dbus_secret(Secret.Value.new(value, -1, 'text/plain'));
        if (!encoded)
            throw failure('unavailable');
        return encoded.deep_unpack();
    }

    async function createItem(collection, attributes, value, label) {
        if (collection === '/')
            throw failure('unavailable');
        const properties = await invoke(collection, propertiesInterface, 'Get',
            new GLib.Variant('(ss)', [collectionInterface, 'Locked']), '(v)');
        if (properties.get_child_value(0).get_variant().get_boolean())
            throw failure('locked');
        await assertCurrent();
        const itemProperties = {
            [`${itemInterface}.Label`]: new GLib.Variant('s', label),
            [`${itemInterface}.Attributes`]: new GLib.Variant('a{ss}', attributes),
        };
        const response = await invoke(collection, collectionInterface, 'CreateItem',
            new GLib.Variant('(a{sv}(oayays)b)', [itemProperties, encode(value), false]), '(oo)');
        const [path, prompt] = response.deep_unpack();
        if (prompt !== '/' || path === '/')
            throw failure('locked');
        if (await readItem(path) !== value)
            throw failure('unavailable');
        return path;
    }

    return {
        async collections() {
            const response = await invoke(root, propertiesInterface, 'Get',
                new GLib.Variant('(ss)', [serviceInterface, 'Collections']), '(v)');
            await assertCurrent();
            return response.get_child_value(0).get_variant().deep_unpack();
        },
        async read(address, reference = null) {
            const path = await find(address, reference);
            return path ? {reference: boundReference(path, reference?.bindingId), value: await readItem(path)} : null;
        },

        async bind(address, collection = null) {
            if (collection && !(await this.collections()).includes(collection))
                throw failure('invalid_collection');
            const path = await find(address, null, collection);
            if (!path)
                throw failure('credential_missing');
            const response = await invoke(path, propertiesInterface, 'Get',
                new GLib.Variant('(ss)', [itemInterface, 'Attributes']), '(v)');
            const attributes = response.get_child_value(0).get_variant().deep_unpack();
            const bindingId = validMarker(attributes[markerAttribute]) ? attributes[markerAttribute] : GLib.uuid_string_random();
            if (attributes[markerAttribute] !== bindingId) {
                await assertCurrent();
                await invoke(path, propertiesInterface, 'Set', new GLib.Variant('(ssv)', [itemInterface, 'Attributes',
                    new GLib.Variant('a{ss}', {...attributes, [markerAttribute]: bindingId})]), '()');
            }
            const reference = boundReference(path, bindingId);
            if (await find(address, reference) !== path)
                throw failure('ambiguous');
            return {reference, value: await readItem(path)};
        },

        async create(address, value, label, collection = null) {
            if (await find(address, null))
                throw failure('occupied');
            if (collection) {
                if (!(await this.collections()).includes(collection))
                    throw failure('invalid_collection');
            } else {
                const alias = await invoke(root, serviceInterface, 'ReadAlias', new GLib.Variant('(s)', ['default']), '(o)');
                [collection] = alias.deep_unpack();
            }
            const bindingId = GLib.uuid_string_random();
            const path = await createItem(collection, {...attributesFor(address), [markerAttribute]: bindingId}, value, label);
            if (await find(address, null) !== path)
                throw failure('ambiguous');
            return {reference: boundReference(path, bindingId), value};
        },

        async copy(address, source, collection, transferId, label) {
            const current = await find(address, source);
            if (!current)
                throw failure('credential_missing');
            if (collection === source.collection || !(await this.collections()).includes(collection))
                throw failure('invalid_collection');
            const attributes = attributesFor(address);
            if (!validMarker(transferId))
                throw failure('invalid_transfer');
            const marked = {...attributes, [markerAttribute]: transferId};
            const inTarget = path => referenceFor(path).collection === collection;
            const candidates = (await pathsFor(attributes)).filter(inTarget);
            const own = (await pathsFor(marked)).filter(inTarget);
            if (own.length > 1 || candidates.some(path => !own.includes(path)))
                throw failure('occupied');
            const value = await readItem(current);
            const path = own[0] ?? await createItem(collection, marked, value, label);
            const all = (await pathsFor(attributes)).filter(inTarget);
            if (all.length !== 1 || all[0] !== path || await readItem(path) !== value)
                throw failure('occupied');
            return boundReference(path, transferId);
        },

        async cancelCopy(address, collection, transferId) {
            if (!validMarker(transferId))
                throw failure('invalid_transfer');
            const matches = (await pathsFor({...attributesFor(address), [markerAttribute]: transferId}))
                .filter(path => referenceFor(path).collection === collection);
            if (matches.length > 1)
                throw failure('ambiguous');
            if (matches.length)
                await this.remove(address, boundReference(matches[0], transferId));
        },

        async replace(address, reference, expected, value) {
            const path = await find(address, reference);
            if (!path || await readItem(path) !== expected)
                return false;
            await assertCurrent();
            await invoke(path, itemInterface, 'SetSecret', new GLib.Variant('((oayays))', [encode(value)]), '()');
            await assertCurrent();
            return true;
        },

        async remove(address, reference) {
            const path = await find(address, reference);
            if (!path)
                return;
            await assertCurrent();
            const result = await invoke(path, itemInterface, 'Delete', null, '(o)');
            await assertCurrent();
            if (result.deep_unpack()[0] !== '/')
                throw failure('locked');
        },
    };
}
