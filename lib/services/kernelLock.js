import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

Gio._promisify(Gio.File.prototype, 'create_readwrite_async', 'create_readwrite_finish');
Gio._promisify(Gio.File.prototype, 'open_readwrite_async', 'open_readwrite_finish');
Gio._promisify(Gio.File.prototype, 'query_info_async', 'query_info_finish');
Gio._promisify(Gio.FileIOStream.prototype, 'query_info_async', 'query_info_finish');
Gio._promisify(Gio.Subprocess.prototype, 'wait_async', 'wait_finish');

/** Keep the returned stream open for the full lease. Never unlink the lock file. */
export async function acquireKernelLock(file, {waitMs = 0} = {}) {
    let stream;
    try {
        stream = await file.create_readwrite_async(Gio.FileCreateFlags.PRIVATE, GLib.PRIORITY_DEFAULT, null);
    } catch (error) {
        if (!error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.EXISTS))
            throw error;
        const info = await file.query_info_async('standard::type,unix::inode,unix::device',
            Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, GLib.PRIORITY_DEFAULT, null);
        if (info.get_file_type() !== Gio.FileType.REGULAR)
            throw new Error('unsafe coordination lock', {cause: error});
        stream = await file.open_readwrite_async(GLib.PRIORITY_DEFAULT, null);
        try {
            const opened = await stream.query_info_async('standard::type,unix::inode,unix::device',
                GLib.PRIORITY_DEFAULT, null);
            if (opened.get_file_type() !== Gio.FileType.REGULAR ||
                opened.get_attribute_uint64('unix::inode') !== info.get_attribute_uint64('unix::inode') ||
                opened.get_attribute_uint32('unix::device') !== info.get_attribute_uint32('unix::device'))
                throw new Error('coordination lock changed', {cause: error});
        } catch (openError) {
            stream.close(null);
            throw openError;
        }
    }

    try {
        // flock operates on the shared open-file description, which outlives the helper.
        const fds = new Gio.UnixFDList();
        fds.append(stream.get_output_stream().get_fd());
        const launcher = new Gio.SubprocessLauncher({
            flags: Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE,
        });
        let child;
        try {
            launcher.take_fd(fds.steal_fds()[0], 3);
            const wait = waitMs ? ['--timeout', String(waitMs / 1000)] : ['--nonblock'];
            child = launcher.spawnv(['/usr/bin/flock', '--exclusive', ...wait, '--conflict-exit-code', '3', '3']);
        } finally {
            launcher.close();
        }
        await child.wait_async(null);
        if (!child.get_successful()) {
            const error = new Error('coordination mutex unavailable');
            if (child.get_if_exited() && child.get_exit_status() === 3)
                error.code = 'busy';
            throw error;
        }
        return stream;
    } catch (error) {
        stream.close(null);
        throw error;
    }
}
