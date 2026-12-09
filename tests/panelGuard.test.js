import GLib from 'gi://GLib';
import {test, assertEqual} from './harness.js';
import {assertShellViewOnly} from '../lib/services/panelGuard.js';

test('panel guard requires a live marker on the current Shell owner', async () => {
    const active = {state: new GLib.Variant('d', 1)};
    for (const [enabled, marker, current, expected] of [
        [active, true, ':1.1', 'ok'], [active, false, ':1.1', 'legacy_active'],
        [active, true, ':1.2', 'legacy_active'], [{}, false, ':1.1', 'ok'],
    ]) {
        let reads = 0;
        const call = async (destination, _path, _interface, method) => {
            if (method === 'GetNameOwner')
                return [reads++ ? current : ':1.1'];
            assertEqual(destination, ':1.1');
            return method === 'GetExtensionInfo' ? [enabled] : [marker];
        };
        const result = await assertShellViewOnly(call).then(() => 'ok', error => error.code);
        assertEqual(result, expected);
    }
});
