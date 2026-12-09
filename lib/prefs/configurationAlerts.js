import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';

import {validThresholdPair} from '../core/alerts.js';
import {action} from './configurationWidgets.js';

function spin(title, value, lower, upper) {
    return new Adw.SpinRow({title,
        adjustment: new Gtk.Adjustment({lower, upper, value, step_increment: 1, page_increment: 5})});
}

export function addSharedAlerts(group, state, apply, reload, toast, _) {
    if (!state?.profile || !state.alertRules) {
        group.add(new Adw.ActionRow({title: _('Configure a profile to edit shared alerts.')}));
        return null;
    }
    const settings = state.alertRules;
    const terminal = new Adw.SwitchRow({title: _('Publish monitor alerts'),
        subtitle: _('Applies to terminal alerts and desktop notifications.'), active: state.terminalAlerts});
    const connection = new Adw.SwitchRow({title: _('Connection alerts'), active: settings.connection});
    const hysteresis = spin(_('Rearm margin (%)'), settings.hysteresis, 1, 20);
    group.add(terminal);
    group.add(connection);
    group.add(hysteresis);
    const labels = {session: _('Session'), week: _('Week'), month: _('Month'), credits: _('Credits')};
    const entries = Object.entries(settings.thresholds).map(([type, rule]) => {
        const expander = new Adw.ExpanderRow({title: labels[type] ?? type, use_markup: false});
        const enabled = new Adw.SwitchRow({title: _('Critical alerts'), active: rule.enabled});
        const percent = spin(_('Critical threshold (%)'), rule.percent, 1, 100);
        const warningEnabled = new Adw.SwitchRow({title: _('Warning alerts'), active: rule.warningEnabled});
        const warningPercent = spin(_('Warning threshold (%)'), rule.warningPercent, 1, 99);
        for (const row of [enabled, percent, warningEnabled, warningPercent])
            expander.add_row(row);
        group.add(expander);
        return [type, {enabled, percent, warningEnabled, warningPercent}];
    });
    const read = () => ({terminalAlerts: terminal.active, alertRules: {
        connection: connection.active, hysteresis: Math.round(hysteresis.value),
        thresholds: Object.fromEntries(entries.map(([type, row]) => [type, {
            enabled: row.enabled.active, percent: Math.round(row.percent.value),
            warningEnabled: row.warningEnabled.active, warningPercent: Math.round(row.warningPercent.value),
        }])),
    }});
    const original = JSON.stringify(read());
    let revision = state.revision;
    let stale = false;
    action(group, _('Alert rules'), async () => {
        const value = read();
        if (Object.values(value.alertRules.thresholds).some(rule =>
            rule.warningEnabled && !validThresholdPair(rule.warningPercent, rule.percent))) {
            toast(_('The warning threshold must be lower than the critical threshold.'));
            return;
        }
        if (await apply({action: 'alerts', value, revision}))
            reload();
    }, {label: _('Save alert rules'), style: 'suggested-action'});
    action(group, _('Discard unsaved alert edits'), reload, {label: _('Reload alert rules')});
    return {
        dirty: () => JSON.stringify(read()) !== original,
        conflict: () => { stale = true; },
        advance: value => { if (!stale) revision = value; },
    };
}
