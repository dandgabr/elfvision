import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import {apiSetupSteps} from '../core/apiSetupHelp.js';
import {GEMINI_PROJECT_NUMBER} from '../core/geminiQuota.js';
import {harnessCredentialSource} from '../core/harnessSources.js';
import {providerMeta} from '../core/providerRegistry.js';
import {safeText} from '../core/text.js';
import {createDemoProviders} from '../providers/demo.js';
import {sharedAppearanceChoice} from '../services/portableProfile.js';
import {addSharedAlerts} from './configurationAlerts.js';
import {watchConfiguration} from './configurationClient.js';
import {action, choice, configurationDialogs, launchConfiguration, wait} from './configurationWidgets.js';
import {termsConfirmer} from './termsDialog.js';

const isActive = operation => ['pending', 'input', 'authorize'].includes(operation.state);

export function configurationPages({window, settings, extensionPath, gettext: _}) {
    const accountsPage = new Adw.PreferencesPage({title: _('Account setup'), icon_name: 'system-users-symbolic'});
    const alertsPage = new Adw.PreferencesPage({title: _('Alerts'), icon_name: 'preferences-system-notifications-symbolic'});
    const dialogs = configurationDialogs(window, _);
    const terms = termsConfirmer({window, gettext: _});
    const harnessTerms = termsConfirmer({window, gettext: _, credentialMode: 'harness'});

    const modeChoices = [['live', _('Live')], ['demo', _('Demo')]];
    const scenarioChoices = [['steady', _('Steady')], ['flaky', _('Intermittent failures')], ['drift', _('Changing usage')]];
    const baseDemoConnectors = createDemoProviders().map(provider => ({
        id: provider.id, providerId: provider.id, label: provider.name,
    }));
    const listeners = new Set();
    const authorizationStatus = new Set();
    const expanded = new Set();
    let viewMode = settings.get_string('data-source');
    let accountGroups = [];
    let alertsGroup = null;
    let alertDraft = null;
    let state = null;
    let lastConfiguration = null;
    let busy = false;
    let closed = false;
    let started = null;
    let launchProblem = null;

    function toast(title) {
        if (!closed)
            window.add_toast(new Adw.Toast({title}));
    }

    function explain(code) {
        return {
            busy: _('Another monitor or account operation owns this profile. Stop it and try again.'),
            stale_revision: _('The profile changed in another window. Review the latest settings and try again.'),
            configuration_unavailable: _('The configuration service is unavailable. Use Configure to start it.'),
            profile_missing: _('Create a profile before configuring Elfvision.'),
            forbidden: _('The configuration service refused this request.'),
            invalid_input: _('Check the values and try again.'),
            invalid_key: _('Check the API key format and try again.'),
            invalid_collection: _('Choose a vault that is available in this session.'),
            legacy_active: _('Disable the legacy extension in every session before continuing.'),
            terms_required: _('Confirm the provider terms before continuing.'),
            credential_unbound: _('Choose an existing vault binding first.'),
            credential_missing: _('The credential is missing. Reconnect the account.'),
            borrowed_credential: _('Switch to an Elfvision-managed credential first.'),
            destination_unavailable: _('The destination vault cannot verify the credential.'),
            oauth_config_missing: _('Configure the provider’s OAuth client before signing in.'),
            locked: _('Unlock the vault and try again.'),
            oauth_unavailable: _('Sign-in is unavailable. Check the provider’s OAuth client settings.'),
            transfer_pending: _('Complete or cancel the vault transfer before continuing.'),
        }[code] ?? _('The configuration service could not complete the request.');
    }

    async function apply(changes, revision = changes.revision ?? state?.revision) {
        if (busy || closed)
            return false;
        busy = true;
        try {
            await client.apply({...changes, revision});
            return true;
        } catch (error) {
            toast(explain(error.code));
            if (error.code === 'stale_revision')
                await client.refresh();
            return false;
        } finally {
            busy = false;
        }
    }

    function authorize(operation, request) {
        const dialog = new Adw.AlertDialog({heading: _('Sign in with your browser'),
            body: _('After signing in, return here. You can also paste the callback URL or authorization code.'),
            close_response: 'cancel', default_response: 'cancel'});
        const controls = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 12});
        const browser = new Gtk.Button({label: _('Open sign-in page'), halign: Gtk.Align.CENTER});
        controls.append(browser);
        const entry = new Gtk.PasswordEntry({placeholder_text: _('Callback URL or authorization code'), activates_default: true});
        entry.update_property([Gtk.AccessibleProperty.LABEL], [_('Callback URL or authorization code')]);
        controls.append(entry);
        dialog.set_extra_child(controls);
        dialog.add_response('cancel', _('Cancel'));
        dialog.add_response('submit', _('Submit callback'));
        dialog.set_response_appearance('submit', Adw.ResponseAppearance.SUGGESTED);
        dialog.set_response_enabled('submit', false);
        entry.connect('changed', () => {
            const valid = !!entry.text.trim();
            dialog.set_response_enabled('submit', valid);
            dialog.set_default_response(valid ? 'submit' : 'cancel');
        });
        browser.connect('clicked', () => {
            try {
                const provider = providerMeta(state?.connectors.find(item => item.id === request.connector)?.providerId);
                const url = GLib.Uri.parse(operation.url, GLib.UriFlags.NONE);
                if (url.get_scheme() !== 'https' || url.get_userinfo() || !provider?.oauth?.authHosts.includes(url.get_host()))
                    throw new Error('Unapproved authorization URL');
                Gio.AppInfo.launch_default_for_uri(operation.url, null);
            } catch {
                toast(_('Could not open the sign-in page.'));
            }
        });

        let finished = false;
        authorizationStatus.add(dialog);
        dialog.connect('response', (_dialog, response) => {
            authorizationStatus.delete(dialog);
            const input = entry.text.trim();
            entry.text = '';
            if (finished || closed)
                return;
            if (response === 'submit') {
                void client.submit(operation.id, input).catch(error => {
                    toast(explain(error.code));
                    void client.cancel(operation.id).catch(() => {});
                });
            } else {
                void client.cancel(operation.id).catch(() => {});
            }
        });
        dialog.present(window);
        return () => {
            finished = true;
            dialog.force_close();
        };
    }

    async function showApiGuide(providerId, stage) {
        const steps = apiSetupSteps(providerId, stage, _);
        if (!steps.length)
            return true;
        const heading = stage === 'oauth' ? _('Set up Google OAuth')
            : stage === 'signin' ? _('Before signing in to Google')
                : _('Get an API key for %s').replace('%s', providerMeta(providerId).name);
        return dialogs.guide(heading, steps);
    }

    async function run(request, {guideShown = false} = {}) {
        const revision = request.revision ?? state?.revision;
        if (busy || closed)
            return null;
        busy = true;
        let closeAuthorization;
        let progress;
        let operation;
        try {
            const providerId = state?.connectors?.find(connector => connector.id === request.connector)?.providerId;
            const stage = {key: 'key', 'oauth-client': 'oauth', connect: 'signin'}[request.action];
            if (!guideShown && stage && !await showApiGuide(providerId, stage))
                return null;
            if (closed)
                return null;
            operation = await client.begin({...request, revision});
            while (!closed && isActive(operation)) {
                if (operation.state === 'authorize' && !closeAuthorization) {
                    progress?.dismiss();
                    closeAuthorization = authorize(operation, request);
                }
                if (operation.state === 'pending' && !progress) {
                    progress = new Adw.Toast({title: _('Account operation in progress'), button_label: _('Cancel'), timeout: 0});
                    progress.connect('button-clicked', () => {
                        void client.cancel(operation.id).catch(() => {});
                    });
                    window.add_toast(progress);
                }
                if (operation.state === 'input') {
                    const kind = operation.kind;
                    const heading = kind === 'key' ? _('Enter an API key') :
                        kind === 'oauth-client' ? _('Configure an OAuth client') : _('Enter the sign-in callback');
                    const body = kind === 'oauth-client'
                        ? providerId === 'gemini-api'
                            ? _('In Google Cloud, create an OAuth client of type Desktop app. Download its JSON and paste it here.')
                            : _('Paste the client ID or the JSON client settings.')
                        : _('This input is sent privately to the configuration service.');
                    const input = await dialogs.input(heading, body, _('Submit'), {secret: true});
                    if (!input) {
                        if (!closed)
                            await client.cancel(operation.id);
                        return null;
                    }
                    operation = await client.submit(operation.id, input);
                } else {
                    await wait(300);
                    if (!closed)
                        operation = await client.operation(operation.id);
                }
            }
            if (!closed && operation.state === 'failed')
                toast(explain(operation.error));
            return operation.state === 'succeeded' ? operation.result : null;
        } catch (error) {
            if (operation && isActive(operation) && error.code !== 'cancelled')
                void client.cancel(operation.id).catch(() => {});
            if (error.code !== 'cancelled')
                toast(explain(error.code));
            return null;
        } finally {
            closeAuthorization?.();
            progress?.dismiss();
            if (operation?.id)
                client.finish(operation.id);
            busy = false;
            if (request.action !== 'vaults')
                await client.refresh();
        }
    }

    async function setupGemini(connector = null) {
        if (!connector?.projectId) {
            const project = await dialogs.input(_('Google Cloud project number'),
                '', _('Continue'), {steps: apiSetupSteps('gemini-api', 'project', _), valid: value => GEMINI_PROJECT_NUMBER.test(value)});
            if (!project || closed) return;
            const change = connector ? {action: 'project', connector: connector.id, value: project}
                : {action: 'add', provider: 'gemini-api', value: project};
            if (!await apply(change)) return;
            connector = state.connectors.find(row => row.providerId === 'gemini-api' && row.projectId === project);
        }
        if (!connector) return;
        const id = connector.id;
        expanded.add(`live:${id}`);
        if (connector.geminiSetup === 'client' && !await run({action: 'oauth-client', connector: id})) return;
        if (state?.connectors.find(row => row.id === id)?.geminiSetup === 'login')
            await run({action: 'connect', connector: id});
    }

    function addVaultActions(group, connector, data, revision) {
        const selectVault = async operation => {
            const result = await run({action: 'vaults', revision});
            const collections = result?.collections ?? [];
            if (!collections.length) {
                if (result)
                    toast(_('No vaults are available in this session.'));
                return;
            }
            const names = collections.map(collection => [collection, collection.split('/').at(-1)]);
            const collection = await dialogs.choose(_('Choose a vault'),
                _('Select a vault provided by the current desktop session.'), _('Continue'), names);
            if (collection)
                await run({action: operation, connector: connector.id, collection, confirm: true, revision});
        };
        if (connector.transfer?.published) {
            action(group, _('Original vault'), async () => {
                if (await dialogs.confirm(_('Delete the credential from the original vault?'),
                    _('Elfvision verifies the destination before it removes the original credential.'), _('Delete original'), true))
                    await run({action: 'remove-origin', connector: connector.id, confirm: true, revision});
            }, {label: _('Delete original'), style: 'destructive-action'});
            action(group, _('Keep the original credential'), async () => {
                if (await dialogs.confirm(_('Finish without deleting the original credential?'),
                    _('The original vault entry will remain after the transfer is cleared.'), _('Keep original')))
                    await run({action: 'forget-origin', connector: connector.id, confirm: true, revision});
            }, {label: _('Keep original')});
        } else if (connector.transfer) {
            action(group, _('Vault transfer pending'), () => void selectVault('move'), {label: _('Retry transfer')});
            action(group, _('Discard the incomplete copy'), async () => {
                if (await dialogs.confirm(_('Cancel the vault transfer?'), _('The original credential remains in its vault.'), _('Cancel transfer')))
                    await run({action: 'cancel-move', connector: connector.id, confirm: true, revision});
            }, {label: _('Cancel transfer')});
        } else {
            action(group, _('Credential vault'), () => void selectVault('bind'), {label: _('Bind to vault')});
            if (['bound', 'available', 'ready', 'vault'].includes(data))
                action(group, _('Transfer credential'), () => void selectVault('move'), {label: _('Move to another vault')});
        }
    }

    function addConnector(group, connector, ordered, demo) {
        const provider = state.providers.find(item => item.id === connector.providerId);
        const mode = demo ? 'demo' : 'live';
        const request = {mode, connector: connector.id, revision: state.revision};
        const connected = demo && state.demo.connected.includes(connector.id);
        const label = safeText(connector.label || provider?.name || connector.id, 100);
        const credentialState = {
            bound: _('Stored in a vault'), unbound: _('Vault binding needed'),
            missing: _('Credential missing'), unavailable: _('Vault unavailable'),
            borrowed: _('Using the tool’s credential'), available: _('Credential available'),
            credential_unbound: _('Vault binding needed'), transfer_pending: _('Vault transfer pending'),
        }[connector.credentialState];
        const expansionKey = `${mode}:${connector.id}`;
        const row = new Adw.ExpanderRow({title: label, use_markup: false, expanded: expanded.has(expansionKey),
            subtitle: demo ? (connected ? _('Simulated account connected') : _('Simulated account disconnected')) :
                [connector.paused ? _('Paused') : _('Tracking'), credentialState].filter(Boolean).join(' · ')});
        group.add(row);
        row.connect('notify::expanded', () => {
            if (row.expanded)
                expanded.add(expansionKey);
            else
                expanded.delete(expansionKey);
        });
        const revision = state.revision;
        action(row, _('Account name'), async () => {
            const name = await dialogs.input(_('Rename account'), '', _('Save'), {text: label});
            if (name && name !== label)
                await apply({...request, action: 'rename', label: name}, revision);
        }, {label: _('Rename')});
        if (!demo && ['openai-api', 'gemini-api'].includes(connector.providerId)) {
            const google = connector.providerId === 'gemini-api';
            const title = google ? _('Google Cloud project number') : _('OpenAI project ID');
            action(row, title, async () => {
                const value = await dialogs.input(title, '', _('Save'), {
                    text: connector.projectId ?? '', allowEmpty: true, steps: apiSetupSteps(connector.providerId, 'project', _),
                    valid: google ? input => GEMINI_PROJECT_NUMBER.test(input) : undefined,
                });
                if (typeof value === 'string')
                    await apply({...request, action: 'project', value: value.trim()}, revision);
            }, {label: connector.projectId || (google ? _('Set project number') : _('Set project ID'))});
        }
        const index = ordered.indexOf(connector.id);
        for (const [step, title] of [[-1, _('Move up')], [1, _('Move down')]]) {
            if (index + step < 0 || index + step >= ordered.length)
                continue;
            action(row, title, () => {
                const order = [...ordered];
                [order[index], order[index + step]] = [order[index + step], order[index]];
                void apply({mode, action: 'reorder', order}, revision);
            });
        }

        const pause = demo ? connected : !connector.paused;
        const toggle = demo ? (pause ? _('Disconnect demo account') : _('Connect demo account')) :
            (pause ? _('Pause') : _('Resume'));
        action(row, _('Tracking'), () => void apply({...request, action: pause ? 'pause' : 'resume'}), {label: toggle});
        if (!demo) {
            const meta = providerMeta(connector.providerId);
            const borrowed = connector.credentialMode === 'harness';
            if (connector.providerId === 'gemini-api' && connector.geminiSetup !== 'ready' && !connector.transfer) {
                action(row, _('Google AI Studio setup'), () => void setupGemini(connector), {label: _('Continue setup')});
            } else if (!borrowed && provider && !connector.transfer) {
                const key = provider.auth === 'api-key';
                action(row, _('Credential'), async () => {
                    if (provider.terms && (!meta || !await terms(meta)))
                        return;
                    await run({...request, action: key ? 'key' : 'connect', acceptTerms: provider.terms});
                }, {label: key ? (connector.credentialState === 'bound' ? _('Replace key') : _('Set API key')) : _('Connect with browser')});
                if (!key)
                    action(row, _('Provider OAuth client'), () => void run({...request, action: 'oauth-client', provider: provider.id}),
                        {label: _('Configure OAuth client')});
            }
            if (!borrowed && provider)
                addVaultActions(row, connector, connector.credentialState, revision);
            if (harnessCredentialSource(connector.providerId)) {
                action(row, _('Credential source'), async () => {
                    if (!borrowed && !await dialogs.confirm(_('Use the credential from the provider’s tool?'),
                        _('Elfvision will use the tool’s existing sign-in. The tool still manages renewal.'), _('Use tool credential')))
                        return;
                    if (!borrowed && provider?.terms && (!meta || !await harnessTerms(meta)))
                        return;
                    await run({...request, action: 'harness', confirm: true, acceptTerms: provider?.terms ?? false,
                        value: {credentialMode: borrowed ? 'extension' : 'harness'}});
                }, {label: borrowed ? _('Use Elfvision credential') : _('Use tool credential')});
            }
        }
        action(row, _('Remove account'), async () => {
            const body = demo ? _('Remove this simulated account from the Demo list.') :
                _('Remove this account and its Elfvision-managed credential from this profile.');
            if (await dialogs.confirm(_('Remove this account?'), body, _('Remove'), true)) {
                await run({...request, action: 'remove', confirm: true});
            }
        }, {label: _('Remove'), style: 'destructive-action'});
    }

    function rebuildAccounts(focusMode = false) {
        for (const group of accountGroups)
            accountsPage.remove(group);
        accountGroups = [];
        const group = (title, description = '') => {
            const item = new Adw.PreferencesGroup({title, description});
            accountsPage.add(item);
            accountGroups.push(item);
            return item;
        };
        const profile = group(_('Local service'));
        if (!state) {
            action(profile, _('Configuration service unavailable'), () => {
                if (started)
                    return;
                try {
                    started = launchConfiguration(extensionPath);
                } catch {
                    started = null;
                }
                if (!started) {
                    launchProblem = _('Could not start the configuration service. Make sure Elfvision is installed.');
                    toast(launchProblem);
                    return;
                }
                launchProblem = null;
                const startFailed = () => {
                    if (closed || state)
                        return;
                    launchProblem = _('The configuration service could not start. Try running elfvision configure-service in a terminal.');
                    toast(launchProblem);
                    rebuildAccounts();
                };
                started.wait_async(null, (process, result) => {
                    started = null;
                    try {
                        process.wait_finish(result);
                        if (!process.get_successful())
                            startFailed();
                    } catch {
                        startFailed();
                    }
                });
            }, {label: _('Configure'), subtitle: launchProblem ?? _('Start the local service to create a profile, edit accounts and configure alerts.'),
                style: 'suggested-action'});
            return;
        }
        const runState = {live: _('Live monitor running'), demo: _('Demo monitor running')}[state.mode] ?? _('Monitor stopped');
        if (!state.profile) {
            const revision = state.revision;
            profile.add(new Adw.ActionRow({title: runState}));
            if (state.mode === 'demo')
                action(profile, _('Monitor'), () => void apply({action: 'monitor', mode: null}), {label: _('Stop monitor')});
            else
                action(profile, _('Start Demo monitor'), () => void apply({action: 'monitor', mode: 'demo'}), {label: _('Start')});
            action(profile, _('New profile'), () => void apply({action: 'create'}),
                {label: _('Create profile'), style: 'suggested-action'});
            action(profile, _('Import the legacy GNOME profile'), async () => {
                if (await dialogs.confirm(_('Migrate the legacy profile?'),
                    _('Confirm that the legacy extension is disabled in all sessions before importing its settings.'), _('Migrate')))
                    await apply({action: 'migrate', confirm: true}, revision);
            }, {label: _('Migrate')});
            return;
        }
        profile.add(new Adw.ActionRow({title: _('Profile ready'), subtitle: runState}));
        if (typeof state.autoStartLive === 'boolean') {
            const startup = new Adw.SwitchRow({title: _('Start Live monitoring at login'), active: state.autoStartLive});
            startup.connect('notify::active', async () => {
                if (!await apply({action: 'auto-start-live', value: startup.active}) && !closed)
                    rebuildAccounts();
            });
            profile.add(startup);
        }
        if (state.mode) {
            action(profile, _('Monitor'), () => void apply({action: 'monitor', mode: null}), {label: _('Stop monitor')});
            const mode = state.mode === 'demo' ? 'live' : 'demo';
            const switchLabel = mode === 'live' ? _('Switch to Live') : _('Switch to Demo');
            action(profile, switchLabel, () => void apply({action: 'monitor', mode}));
        } else {
            for (const [mode, title] of [['live', _('Start Live monitor')], ['demo', _('Start Demo monitor')]])
                action(profile, title, () => void apply({action: 'monitor', mode}), {label: _('Start')});
        }

        const accounts = group(_('Accounts'));
        const modeSelector = choice(_('Accounts to manage'), modeChoices, viewMode);
        accounts.add(modeSelector);
        if (focusMode)
            modeSelector.grab_focus();
        modeSelector.connect('notify::selected', () => {
            viewMode = modeChoices[modeSelector.selected][0];
            rebuildAccounts(true);
        });
        const demo = viewMode === 'demo';
        const entries = demo ? state.demo.connectors : state.connectors;
        const byId = new Map(entries.map(item => [item.id, item]));
        const sorted = [...new Set([...(demo ? state.demo.order : state.order ?? []), ...byId.keys()])].filter(id => byId.has(id));
        const providers = state.providers.map(item => [item.id, item.name]);
        if (demo) {
            const scenario = choice(_('Demo scenario'), scenarioChoices, state.demo.scenario);
            accounts.add(scenario);
            scenario.connect('notify::selected', () => {
                void apply({action: 'demo', mode: 'demo', value: {scenario: scenarioChoices[scenario.selected][0]}});
            });
        }
        if (providers.length) {
            const revision = state.revision;
            action(accounts, _('New account'), async () => {
                const provider = await dialogs.choose(_('Add an account'), _('Choose a provider.'), _('Add'), providers);
                if (provider === 'gemini-api' && !demo)
                    await setupGemini();
                else if (!demo && ['openai-api', 'anthropic-api'].includes(provider)) {
                    if (!await showApiGuide(provider, 'key') || closed || !state)
                        return;
                    const ids = new Set(state.connectors.map(row => row.id));
                    if (!await apply({action: 'add', mode: 'live', provider}, state.revision))
                        return;
                    const added = state?.connectors.filter(row => row.providerId === provider && !ids.has(row.id));
                    if (added?.length === 1)
                        await run({action: 'key', connector: added[0].id}, {guideShown: true});
                } else if (provider) {
                    await apply({action: 'add', mode: demo ? 'demo' : 'live', provider}, revision);
                }
            }, {label: _('Add account'), style: 'suggested-action'});
        }
        if (!sorted.length)
            accounts.add(new Adw.ActionRow({title: _('No accounts')}));
        for (const id of sorted)
            addConnector(accounts, byId.get(id), sorted, demo);

        if (demo && sorted.length) {
            const revision = state.revision;
            action(accounts, _('Remove all accounts'), async () => {
                if (await dialogs.confirm(_('Remove all Demo accounts?'),
                    _('This removes the simulated accounts from the Demo list.'), _('Remove all'), true))
                    await run({action: 'remove-all', mode: 'demo', confirm: true, revision});
            }, {label: _('Remove all'), style: 'destructive-action'});
        } else if (!demo) {
            const revision = state.revision;
            const vaults = group(_('Vaults'));
            action(vaults, _('Available vaults'), async () => {
                const result = await run({action: 'vaults'});
                if (result)
                    toast(result.collections.length ? result.collections.map(vault => vault.split('/').at(-1)).join(', ') :
                        _('No vaults are available in this session.'));
            }, {label: _('List vaults')});
            action(vaults, _('Recover accounts'), async () => {
                if (await dialogs.confirm(_('Recover accounts from the vault?'),
                    _('Elfvision looks for its saved credentials and restores the corresponding accounts to this profile.'), _('Recover')))
                    await run({action: 'recover', confirm: true, revision});
            }, {label: _('Recover')});
            action(vaults, _('Remove all accounts'), async () => {
                if (await dialogs.confirm(_('Remove all Live accounts?'),
                    _('This removes the Live accounts and their Elfvision-managed credentials from this profile.'), _('Remove all'), true))
                    await run({action: 'remove-all', confirm: true, revision});
            }, {label: _('Remove all'), style: 'destructive-action'});
        }
    }

    function rebuildAlerts() {
        if (closed)
            return;
        if (alertsGroup)
            alertsPage.remove(alertsGroup);
        alertsGroup = new Adw.PreferencesGroup({title: _('Shared alert rules')});
        alertsPage.add(alertsGroup);
        alertDraft = addSharedAlerts(alertsGroup, state, apply, rebuildAlerts, toast, _);
    }

    function sync(value) {
        if (closed)
            return;
        const previous = state;
        state = value;
        if (value)
            lastConfiguration = value;
        if (previous && !value) {
            dialogs.dismiss();
            terms.cancel();
            harnessTerms.cancel();
            for (const dialog of authorizationStatus)
                dialog.force_close();
        }
        if (JSON.stringify(previous) === JSON.stringify(value))
            return;
        rebuildAccounts();
        const sameProfile = previous?.profile === value?.profile;
        const sameAlerts = previous?.terminalAlerts === value?.terminalAlerts &&
            JSON.stringify(previous?.alertRules) === JSON.stringify(value?.alertRules);
        if (!sameProfile || (!sameAlerts && !alertDraft?.dirty())) {
            rebuildAlerts();
        } else if (sameAlerts) {
            alertDraft?.advance(value?.revision);
        } else {
            alertDraft?.conflict();
        }
        for (const listener of listeners)
            listener();
    }

    const client = watchConfiguration(sync);
    rebuildAccounts();
    rebuildAlerts();
    window.connect('close-request', () => {
        closed = true;
        client.close();
        dialogs.close();
        terms.cancel();
        harnessTerms.cancel();
        for (const dialog of authorizationStatus)
            dialog.force_close();
        authorizationStatus.clear();
        listeners.clear();
        return false;
    });

    const registry = demo => demo ? (state?.demo.connectors ?? baseDemoConnectors) : state?.connectors ?? null;
    registry.subscribe = listener => {
        listeners.add(listener);
        return () => listeners.delete(listener);
    };

    function sharedChoice(key, localKey, choices, title, subtitle) {
        const read = () => sharedAppearanceChoice(state ?? lastConfiguration, key) ?? settings.get_string(localKey);
        const row = choice(title, choices, read());
        const update = () => {
            row.sensitive = state !== null;
            row.subtitle = state ? subtitle : _('Use Configure in Account setup to change this setting.');
            row.selected = Math.max(0, choices.findIndex(([value]) => value === read()));
        };
        update();
        listeners.add(update);
        const handler = settings.connect(`changed::${localKey}`, update);
        window.connect('close-request', () => { settings.disconnect(handler); return false; });
        row.connect('notify::selected', async () => {
            const newValue = choices[row.selected]?.[0];
            if (!newValue || newValue === read())
                return;
            if (!state) {
                update();
                return;
            }
            if (state?.profile) {
                await apply({action: 'appearance', value: {[key]: newValue}});
                update();
            } else {
                settings.set_string(localKey, newValue);
            }
        });
        return row;
    }

    return {accountsPage, alertsPage, registry, sharedChoice};
}
