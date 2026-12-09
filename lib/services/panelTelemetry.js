import {busIdentity, reconnectDelay, watchPortableIdentity} from './portableBus.js';
import {openPortableProfile} from './portableProfile.js';
import {diag} from './diagnostics.js';

export async function watchPanelTelemetry({demo, configuration, cancellable, observe, setIdentity, setLabels}) {
    try {
        const legacy = !demo && !configuration ? openPortableProfile() : null;
        let metadata = null;
        if (legacy) {
            while (!cancellable.is_cancelled()) {
                metadata = await legacy.loadPanelMetadata();
                if (metadata || cancellable.is_cancelled())
                    break;
                observe({error: 'profile_missing'});
                await reconnectDelay(cancellable);
            }
        }
        if (cancellable.is_cancelled())
            return;
        const identity = await busIdentity(demo, configuration?.profile ?? metadata?.id ?? null);
        if (cancellable.is_cancelled())
            return;
        setIdentity(identity);
        if (metadata)
            setLabels(metadata.connectors);
        let labelsNeedRefresh = Boolean(legacy);
        let generation = 0;
        await watchPortableIdentity(identity, {cancellable, observe(value) {
            observe(value);
            if (!legacy)
                return;
            if (value.error) {
                labelsNeedRefresh = true;
                generation++;
            } else if (labelsNeedRefresh) {
                labelsNeedRefresh = false;
                const expected = generation;
                legacy.loadPanelMetadata().then(current => {
                    if (!cancellable.is_cancelled() && expected === generation && current?.id === identity.profile)
                        setLabels(current.connectors);
                }, () => {
                    if (!cancellable.is_cancelled() && expected === generation) {
                        labelsNeedRefresh = true;
                        diag.log('file.failed', {phase: 'config', cause: 'read'});
                    }
                });
            }
        }});
    } catch (error) {
        if (!cancellable.is_cancelled())
            observe({error: error.code === 'profile_missing' ? 'profile_missing' : 'ipc_unavailable'});
    }
}
