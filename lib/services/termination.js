import GLib from 'gi://GLib';
import GLibUnix from 'gi://GLibUnix';

export function onTermination(callback) {
    const signals = [1, 2, 15]; // SIGHUP, SIGINT and SIGTERM on Linux.
    const handlers = signals.map(signal => GLibUnix.signal_add(GLib.PRIORITY_HIGH, signal, () => {
        callback(signal);
        return GLib.SOURCE_CONTINUE;
    }));
    return () => handlers.forEach(id => GLib.source_remove(id));
}
