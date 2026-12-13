// Synthetic API monetary cards and empty-registry regression in the private test shell only.
(async () => {
    const result = global.gaqProviderReports = {finished: false, cases: [], error: ''};
    let service;
    const wait = ms => new Promise(resolve => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => { resolve(); return GLib.SOURCE_REMOVE; }));
    const check = (value, message) => { if (!value) throw new Error(message); };
    try {
        let indicator = Main.panel.statusArea['gnome-ai-quota@dandgabr.github.io'];
        check(indicator, 'private extension missing');
        const settings = indicator._settings;
        check(settings.get_string('data-source') === 'demo', 'probe requires the private demo source');
        const scratch = GLib.getenv('WORK');
        check(scratch && GLib.get_home_dir() === `${scratch}/home`, 'probe requires a private profile');
        const Shell = imports.gi.Shell;
        const St = imports.gi.St;
        const root = indicator._extension.path;
        const {MeterBar} = await import(`file://${root}/lib/ui/meter.js`);
        const {openPortableProfile} = await import(`file://${root}/lib/services/portableProfile.js`);
        const profile = openPortableProfile();
        const startDemo = async (ids, scenario = 'steady') => {
            if (service) {
                service.send_signal(15);
                await new Promise(resolve => service.wait_async(null, resolve));
                service = null;
            }
            const lease = await profile.acquire();
            try {
                await profile.initialize();
                await profile.update(config => ({...config, demo: {configured: true,
                    connectors: ids.map(id => ({id, providerId: id, label: '', username: ''})),
                    connected: ids, order: [], scenario}}));
            } finally {
                lease.close();
            }
            service = Gio.Subprocess.new([`${root}/elfvision`, '--demo', 'serve'], Gio.SubprocessFlags.STDOUT_SILENCE);
            for (let attempt = 0; attempt < 80; attempt++) {
                const snapshots = indicator._controller.snapshots();
                if (indicator._controller.state === 'ready' && snapshots.length === ids.length &&
                    ids.every(id => snapshots.some(row => row.id === id && row.metrics.length > 0)))
                    return;
                await wait(100);
            }
            throw new Error('Portable Demo snapshots did not match the configured profile');
        };
        Main.overview.hide(); Main.welcomeDialog?.close(); await wait(500);
        settings.set_boolean('auto-open', false);
        settings.set_string('theme', 'sistema-gnome'); settings.set_string('color-scheme', 'light');
        settings.set_string('effects-mode', 'off');
        const directory = `${GLib.getenv('WORK')}/captures/docs/temp/reviews/assets/provider-expansion`;
        const folder = Gio.File.new_for_path(directory);
        if (!folder.query_exists(null)) folder.make_directory_with_parents(null);
        for (const [id, capped] of [['openai-api', true], ['anthropic-api', false]]) {
            indicator.menu.close(false);
            await startDemo([id]);
            indicator.menu.open(false); await wait(300);
            const current = Main.panel.statusArea['gnome-ai-quota@dandgabr.github.io'];
            const snapshot = current._controller.snapshots().find(s => s.id === id);
            const card = current._cards.get(id);
            check(snapshot && card && current._cards.size === 1, `${id}: only selected connector rendered`);
            check(Gio.File.new_for_path(current._iconPath(id)).query_exists(null), `${id}: packaged icon exists`);
            check(Number.isFinite(snapshot.metrics[0].percentUsed) === capped, `${id}: cap semantics`);
            check(current._barItems.get(id)._meter.visible === capped, `${id}: top-bar meter requires a known cap`);
            check(card._hero.text.includes(id === 'openai-api' ? '24.80' : '37.60'), `${id}: complete currency reading`);
            const [textWidth] = card._hero.clutter_text.get_layout().get_pixel_size();
            check(textWidth <= card._hero.width + 1, `${id}: hero text is not clipped`);
            // Uncapped spending must have no fictional summary percentage meter.
            if (!capped) check(!card._summaryMeter.visible, `${id}: unknown cap has no percentage meter`);
            const walk = actor => [actor, ...actor.get_children().flatMap(walk)];
            check(!walk(card).some(a => a instanceof St.Label && /NaN|undefined/.test(a.text)), `${id}: no invalid text`);
            const stream = Gio.File.new_for_path(`${directory}/${id}.png`).replace(null, false, Gio.FileCreateFlags.NONE, null);
            try { await new Shell.Screenshot().screenshot(false, stream); } finally { stream.close(null); }
            card._toggle.emit('clicked', 1); await wait(250);
            check(card._body.visible, `${id}: expanded report body is visible`);
            check(walk(card._body).filter(a => a instanceof MeterBar).length === (capped ? 1 : 0), `${id}: expanded meter matches cap availability`);
            check(!walk(card).some(a => a instanceof St.Label && /NaN|undefined/.test(a.text)), `${id}: expanded amounts are valid`);
            const labels = walk(card._body).filter(a => a instanceof St.Label).map(a => a.text);
            check(labels.some(text => text.includes(capped ? 'Example model' : 'Example model group')), `${id}: configured limits reach the card`);
            if (!capped)
                check(labels.some(text => text.includes('Provider data as of')), `${id}: report freshness reaches the card`);
            const expanded = Gio.File.new_for_path(`${directory}/${id}-expanded.png`).replace(null, false, Gio.FileCreateFlags.NONE, null);
            try { await new Shell.Screenshot().screenshot(false, expanded); } finally { expanded.close(null); }
            result.cases.push(id);
        }
        await startDemo([]);
        await wait(900);
        indicator = Main.panel.statusArea['gnome-ai-quota@dandgabr.github.io'];
        check(indicator._controller.snapshots().length === 0 && indicator._cards.size === 0, 'empty demo has no ghost connector');
        check(indicator._emptyBox.visible && indicator._addAccount.visible && indicator._emptyIcon.visible, 'empty demo offers Add account instead of waiting for nonexistent data');
        await startDemo([], 'drift'); await wait(900);
        indicator = Main.panel.statusArea['gnome-ai-quota@dandgabr.github.io'];
        check(indicator._controller.snapshots().length === 0 && indicator._cards.size === 0, 'empty demo remains empty after scenario change');
        result.finished = true;
    } catch (error) {
        result.error = String(error.message);
    } finally {
        service?.send_signal(15);
        result.finished = true;
    }
})(); 'GAQ_PROVIDER_REPORTS_STARTED'
