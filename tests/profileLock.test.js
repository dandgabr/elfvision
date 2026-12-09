import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {acquireKernelLock} from '../lib/services/kernelLock.js';
import {createDisconnectStore, pause, processIdentity} from '../lib/services/disconnectStore.js';
import {assertEqual, assertTrue, test, tmpDir} from './harness.js';

test('profile lock: contention fails without replacing the permanent lock file', async () => {
    const directory = GLib.dir_make_tmp('elfvision-lock-XXXXXX');
    const file = Gio.File.new_for_path(GLib.build_filenamev([directory, 'profile.lock']));
    try {
        const first = await acquireKernelLock(file);
        const inode = file.query_info('unix::inode', Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null)
            .get_attribute_uint64('unix::inode');
        try {
            let code;
            try {
                const second = await acquireKernelLock(file);
                second.close(null);
            } catch (error) {
                code = error.code;
            }
            assertTrue(code === 'busy');
        } finally {
            first.close(null);
        }
        const successor = await acquireKernelLock(file);
        successor.close(null);
        assertTrue(file.query_info('unix::inode', Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null)
            .get_attribute_uint64('unix::inode') === inode);
    } finally {
        if (file.query_exists(null))
            file.delete(null);
        GLib.rmdir(directory);
    }
});

test('profile lock: file-only coordination works without a bus connection', async () => {
    const directory = tmpDir();
    const identity = await processIdentity();
    const store = createDisconnectStore({directory, identity, connection: null});
    await store.transact(async current => ({state: {...current, version: 1, epoch: 'synthetic-profile'}, value: null}));
    assertTrue((await store.read()).epoch === 'synthetic-profile');
});

test('profile lock: coordination falls back when inotify is exhausted', async () => {
    const directory = tmpDir();
    const identity = await processIdentity();
    const store = createDisconnectStore({directory, identity, connection: null,
        monitorDirectory: () => { throw new Error('synthetic inotify quota'); }});
    await store.transact(async () => ({state: {version: 1, epoch: 'before'}, value: null}));
    let deliver;
    const seen = [];
    const next = () => new Promise(resolve => { deliver = resolve; });
    const initial = next();
    const stop = store.watch(async () => {
        const {epoch} = await store.read();
        seen.push(epoch);
        deliver(epoch);
    });
    try {
        assertEqual(await initial, 'before');
        const changed = next();
        await store.transact(async () => ({state: {version: 1, epoch: 'after'}, value: null}));
        assertEqual(await changed, 'after');
    } finally {
        stop();
    }
    await store.transact(async () => ({state: {version: 1, epoch: 'stopped'}, value: null}));
    await pause(550);
    assertEqual(seen, ['before', 'after']);
});
