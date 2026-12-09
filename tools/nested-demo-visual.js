/* global GLib, Main, global */
// Exercises the actual nested Shell. Captures only the sandboxed stage.
(async () => {
    const result = global.elfvisionDevKitVisual = {finished: false, error: '', cases: []};
    const wait = ms => new Promise(resolve => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
        resolve();
        return GLib.SOURCE_REMOVE;
    }));
    const check = (condition, description) => {
        if (!condition)
            throw new Error(description);
        result.cases.push(description);
    };
    const current = () => Main.panel.statusArea[GLib.getenv('UUID')];
    try {
        let indicator = current();
        const work = GLib.getenv('WORK');
        if (!work || GLib.getenv('XDG_RUNTIME_DIR') !== `${work}/runtime` ||
            indicator._settings.get_string('data-source') !== 'demo')
            throw new Error('Expected the private Demo session');
        const {default: Gio} = await import('gi://Gio');
        const {default: Shell} = await import('gi://Shell');
        const {default: Clutter} = await import('gi://Clutter');
        Main.overview.hide();
        Main.welcomeDialog?.close();
        const settings = indicator._settings;
        const keyboard = global.stage.get_context().get_backend().get_default_seat().create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
        const press = async key => {
            keyboard.notify_keyval(GLib.get_monotonic_time(), key, Clutter.KeyState.PRESSED);
            keyboard.notify_keyval(GLib.get_monotonic_time(), key, Clutter.KeyState.RELEASED);
            await wait(150);
        };
        for (let i = 0; i < 75 && (!Main.layoutManager.primaryMonitor || !indicator.mapped); i++)
            await wait(100);
        result.stage = [global.stage.width, global.stage.height];
        check(Main.layoutManager.primaryMonitor && indicator.mapped, 'DevKit monitor and panel are mapped');
        check(result.stage.every(dimension => dimension > 0), 'Nested monitor has a visible stage');
        for (let i = 0; i < 50 && (Main.overview.visible || Main.layoutManager._startingUp); i++)
            await wait(100);
        indicator.menu.open(false);
        for (let i = 0; i < 25 && !indicator.menu.actor.mapped; i++)
            await wait(100);
        result.popup = {open: indicator.menu.isOpen, mapped: indicator.menu.actor.mapped,
            parentMapped: indicator.menu.actor.get_parent()?.mapped, indicatorMapped: indicator.mapped};
        check(indicator.menu.isOpen && indicator.menu.actor.mapped, 'Popup opens on the nested stage');
        check(indicator._updated.text.includes(indicator._t.gettext('Demo data (made up)')), 'Popup identifies Demo');
        check([...indicator._cards.values()].some(card => card._name.text && !card._name.text.includes('undefined')),
            'Cards display provider names');
        const visibleText = actor => actor.mapped ?
            [actor.text, ...actor.get_children().flatMap(visibleText)].filter(value => typeof value === 'string') : [];
        const labels = visibleText(indicator._popupRoot);
        check(labels.some(label => label.includes('% used')) && labels.some(label => label.includes('resets in')),
            'The popup renders quota percentages and reset labels');
        indicator._refreshButton.grab_key_focus();
        check(global.stage.get_key_focus() === indicator._refreshButton, 'Refresh accepts keyboard focus');
        await press(Clutter.KEY_Tab);
        const focus = global.stage.get_key_focus();
        check(focus && focus !== indicator._refreshButton && indicator.menu.actor.contains(focus), 'Tab moves focus within the popup');

        for (const scheme of ['light', 'dark']) {
            settings.set_string('color-scheme', scheme);
            await wait(300);
            check(indicator.menu.actor.has_style_class_name(`gaq-scheme-${scheme}`), `The popup applies the ${scheme} theme`);
            const file = Gio.File.new_for_path(`${work}/captures/popup-${scheme}.png`);
            const stream = file.replace(null, false, Gio.FileCreateFlags.NONE, null);
            try {
                await new Shell.Screenshot().screenshot(false, stream);
            } finally {
                stream.close(null);
            }
        }
        const [contentX, contentY] = indicator._popupRoot.get_transformed_position();
        const [contentWidth, contentHeight] = indicator._popupRoot.get_transformed_size();
        result.popup.contentBounds = [contentX, contentY, contentWidth, contentHeight];
        check(contentX >= -1 && contentY >= -1 && contentX + contentWidth <= global.stage.width + 1 &&
            contentY + contentHeight <= global.stage.height + 1, 'Popup content fits inside the nested monitor');
        await press(Clutter.KEY_Escape);
        check(!indicator.menu.isOpen, 'Escape closes the popup');
        const original = indicator;
        settings.set_string('position', 'left');
        await wait(200);
        indicator = current();
        check(indicator !== original && indicator._position === 'left' && Main.panel._leftBox.contains(indicator),
            'Changing the presentation setting moves the indicator to the left box');
    } catch (error) {
        result.error = error.message;
    } finally {
        result.finished = true;
        GLib.file_set_contents(`${GLib.getenv('WORK')}/captures/visual.json`, JSON.stringify(result));
    }
})();
'ELFVISION_VISUAL_STARTED';
