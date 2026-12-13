/* global TextEncoder */
// Connector identifiers are local opaque identities; provider types remain registry-owned.
import {providerMeta, RETIRED_PROVIDER_IDS} from './providerRegistry.js';
import {harnessCredentialSource} from './harnessSources.js';
import {OPENAI_PROJECT_PATTERN} from './apiUsage.js';
import {GEMINI_PROJECT_NUMBER} from './geminiQuota.js';

export function isConnectorProject(providerId, projectId) {
    if (typeof projectId !== 'string') return false;
    if (providerId === 'openai-api') return projectId === '' || OPENAI_PROJECT_PATTERN.test(projectId);
    return providerId === 'gemini-api' && (projectId === '' || GEMINI_PROJECT_NUMBER.test(projectId));
}
export const MAX_CONNECTORS = 32;
export const MAX_CONNECTOR_BYTES = 16384;
export const MAX_SAVED_CONNECTOR_BYTES = MAX_CONNECTOR_BYTES * 4;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function providerIdForConnector(id, {includeRetired = false} = {}) {
    if (typeof id !== 'string') return null;
    const allowed = provider => providerMeta(provider)?.available ||
        (includeRetired && RETIRED_PROVIDER_IDS.includes(provider));
    if (allowed(id)) return id;
    const [provider, suffix, ...rest] = id.split('--');
    return rest.length === 0 && allowed(provider) && UUID.test(suffix ?? '') ? provider : null;
}
function plain(value, max) {
    return typeof value === 'string' && value.length <= max && ![...value].some(character => { const code = character.codePointAt(0); return code < 32 || (code >= 127 && code <= 159) || (code >= 0x202a && code <= 0x202e) || (code >= 0x2066 && code <= 0x2069); });
}
export function isRetiredConnector(id) {
    return RETIRED_PROVIDER_IDS.includes(providerIdForConnector(id, {includeRetired: true}));
}
export function validateConnectors(entries, {includeRetired = false} = {}) {
    const max = includeRetired ? MAX_CONNECTORS * 2 : MAX_CONNECTORS;
    if (!Array.isArray(entries) || entries.length > max) throw new Error('invalid connector collection');
    const seen = new Set();
    let retired = 0;
    return entries.map(entry => {
        const credentialMode = entry?.credentialMode ?? 'extension';
        const projectId = entry?.projectId ?? '';
        const provider = providerIdForConnector(entry?.id, {includeRetired});
        if (!provider || provider !== entry.providerId || seen.has(entry.id) ||
            !['extension', 'harness'].includes(credentialMode) || (credentialMode === 'harness' && !harnessCredentialSource(entry.providerId)) ||
            !plain(entry.label, 64) || !plain(entry.username, 64) || (projectId !== '' && !isConnectorProject(provider, projectId)))
            throw new Error('invalid connector metadata');
        seen.add(entry.id);
        if (RETIRED_PROVIDER_IDS.includes(provider))
            retired++;
        if (retired > MAX_CONNECTORS || seen.size - retired > MAX_CONNECTORS)
            throw new Error('invalid connector collection');
        return {id: entry.id, providerId: entry.providerId, label: entry.label, username: entry.username,
            ...(credentialMode === 'harness' ? {credentialMode} : {}), ...(projectId ? {projectId} : {})};
    });
}
export function decodeConnectors(value, {includeRetired = false} = {}) {
    if (value === '') return [];
    if (typeof value !== 'string' || new TextEncoder().encode(value).length > MAX_SAVED_CONNECTOR_BYTES) throw new Error('invalid connector registry');
    const parsed = JSON.parse(value);
    if (parsed.version !== 1) throw new Error('unsupported connector registry');
    // The fictional prepaid connector of earlier versions no longer exists; a saved demo registry
    // that still lists it must stay valid instead of being rejected as a whole.
    const connectors = Array.isArray(parsed.connectors)
        ? parsed.connectors.filter(entry => entry?.providerId !== 'example-credits') : parsed.connectors;
    const validated = validateConnectors(connectors, {includeRetired: true});
    return includeRetired ? validated : validated.filter(entry => !isRetiredConnector(entry.id));
}
