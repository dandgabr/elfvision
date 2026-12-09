// Only synthetic credentials in the disposable headless Shell session.
(async () => {
    const result = global.gaqSyntheticOAuth = {finished: false, cases: [], error: ''};
    const wait = ms => new Promise(resolve => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
        resolve();
        return GLib.SOURCE_REMOVE;
    }));
    const check = (value, message) => { if (!value) throw new Error(message); };
    const current = () => Main.panel.statusArea['gnome-ai-quota@dandgabr.github.io'];
    const until = async (predicate, message) => {
        for (let i = 0; i < 150; i++) {
            if (predicate())
                return;
            await wait(100);
        }
        throw new Error(message);
    };
    let service;
    try {
        const work = GLib.getenv('WORK');
        check(work && GLib.getenv('GSETTINGS_BACKEND') === 'keyfile'
            && ['CONFIG', 'CACHE', 'STATE', 'DATA'].every(name => GLib.getenv(`XDG_${name}_HOME`) === `${work}/${name.toLowerCase()}`)
            && GLib.getenv('XDG_RUNTIME_DIR') === `${work}/runtime`, 'probe requires the complete private headless harness');
        check(GLib.getenv('GAQ_TEST_OO7') === '1', 'live OAuth requires the isolated oo7 harness');
        const {default: Gio} = await import('gi://Gio');
        Gio._promisify(Gio.Subprocess.prototype, 'communicate_utf8_async', 'communicate_utf8_finish');
        Gio._promisify(Gio.Subprocess.prototype, 'wait_async', 'wait_finish');
        const settings = current()._settings;
        const path = current()._extension.path;
        const cli = [`${path}/elfvision`];
        const run = async (...args) => {
            const child = Gio.Subprocess.new([...cli, ...args], Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
            const [stdout] = await child.communicate_utf8_async(null, null);
            check(child.get_successful(), `portable command failed: ${args[0]}`);
            return JSON.parse(stdout);
        };
        const start = (...args) => Gio.Subprocess.new([...cli, ...args, 'serve'], Gio.SubprocessFlags.STDOUT_SILENCE);
        const stop = async () => {
            service.send_signal(15);
            await service.wait_async(null);
            service = null;
        };
        await until(() => current()._controller.state === 'service_absent', 'Demo auto-started or never became absent');
        service = start('--demo');
        await until(() => current()._cards.size > 0, 'Demo snapshot did not render');
        await current()._controller.refresh();
        check(['accepted', 'grouped', 'limited'].includes(current()._controller.receipt), 'missing refresh receipt');
        await stop();
        await until(() => current()._controller.state === 'service_absent', 'Demo loss not observed');
        check(current()._controller.snapshots().every(row => row.source.kind === 'stale'), 'offline metrics shown as fresh');
        service = start('--demo');
        await until(() => current()._controller.state === 'ready', 'Demo did not resync after restart');
        await stop();

        // The active client must allow Live edits without allowing an active legacy collector.
        settings.set_string('data-source', 'live');
        await until(() => current()._controller.state === 'profile_missing', 'missing Live profile not shown');
        await run('migrate', '--legacy-disabled', '--json');
        const live = await run('add', 'codex', '--json');
        const {storeSecret, OAUTH_TOKENS} = await import(`file://${path}/lib/services/secrets.js`);
        const {getDisconnectGate} = await import(`file://${path}/lib/services/disconnectGate.js`);
        const gate = getDisconnectGate();
        try {
            const ticket = await gate.capture('codex');
            await storeSecret(live.connector, OAUTH_TOKENS, 'invalid-synthetic-token-encoding', 'Private probe', {ticket});
        } finally {
            await gate.close();
        }
        await run('bind', live.connector, '--json');
        service = start();
        await until(() => current()._controller.snapshots().some(row => row.id === live.connector &&
            row.state === 'network' && row.credentialState === 'unreadable'),
            'Live unreadable OAuth credential status never reached the panel');
        await until(() => {
            const indicator = current();
            const card = indicator._cards.get(live.connector);
            return card?._pill.text === `⚠ ${indicator._t.gettext('Credential unreadable')}` &&
                card._focusTargets.get('configure')?.label === indicator._t.gettext('Open Settings');
        }, 'Live card did not show the unreadable credential and its Settings action');
        await stop();
        result.cases.push('live-oauth');
    } catch (error) {
        result.error = String(error.message);
    } finally {
        service?.force_exit();
        result.finished = true;
    }
})(); 'GAQ_SYNTHETIC_OAUTH_STARTED'
