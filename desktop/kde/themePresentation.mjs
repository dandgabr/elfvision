const materials = ['opaque', 'translucent', 'decorative-glass', 'frosted-glass'];
const light = {bg: '#ffffff', surface: '#f5f6f8', surface2: '#e9ecf0', fg: '#202124', accent: '#175c9e'};
const dark = {bg: '#202124', surface: '#2c2e33', surface2: '#383b40', fg: '#fafafa', accent: '#90c4f8'};
const numericColor = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

function channels(value) {
    let hex = String(value).slice(1);
    if (hex.length === 3)
        hex = hex.split('').map(character => character + character).join('');
    return [0, 2, 4].map(offset => parseInt(hex.slice(offset, offset + 2), 16) / 255);
}

function luminance(channels) {
    const [r, g, b] = channels.map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function ratio(first, second) {
    return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

export function contrast(first, second) {
    return ratio(luminance(channels(first)), luminance(channels(second)));
}

function color(value, fallback) {
    return numericColor.test(String(value)) ? String(value) : fallback;
}

function ensureContrast(candidate, backgrounds, target, backup) {
    const candidates = [candidate, backup, '#000000', '#ffffff'].filter(Boolean);
    const score = ink => Math.min(...backgrounds.map(background => contrast(ink, background)));
    return candidates.find(ink => score(ink) >= target)
        ?? candidates.reduce((best, ink) => score(ink) > score(best) ? ink : best);
}

function resolveFont(stack, families, generic) {
    const installed = Array.from(families);
    for (const name of [stack?.name, ...(stack?.fallbacks ?? [])]) {
        const match = name && installed.find(family => family.toLowerCase() === name.toLowerCase());
        if (match)
            return match;
    }
    return stack?.generic ?? generic ?? '';
}

export function theme(entries, id, colorScheme, system = {}, families = []) {
    const preferDark = colorScheme === 'dark' || (colorScheme !== 'light'
        && luminance(channels(color(system.bg, light.bg))) < 0.25);
    const variant = preferDark ? 'dark' : 'light';
    const defaults = preferDark ? dark : light;
    const entry = Array.from(entries).find(candidate => candidate.id === id);
    const scheme = entry?.schemes?.[variant] ?? {};
    const systemBackground = colorScheme === 'light' || colorScheme === 'dark' ? defaults : {
        bg: color(system.bg, defaults.bg), surface: color(system.surface, defaults.surface),
        surface2: color(system.surface2, defaults.surface2), fg: color(system.fg ?? system.foreground, defaults.fg),
    };
    const bg = color(scheme.bg, systemBackground.bg);
    const surface = color(scheme.surface, systemBackground.surface);
    const surface2 = color(scheme['surface-2'], systemBackground.surface2);
    const backgrounds = [bg, surface, surface2];
    const fg = ensureContrast(color(scheme.fg, systemBackground.fg), backgrounds, 4.5);
    const muted = ensureContrast(color(scheme.muted, preferDark ? '#c2c4cb' : '#515960'), backgrounds, 4.5, fg);
    const accent = color(scheme.accent, color(system.accent, defaults.accent));
    const border = ensureContrast(color(scheme.border, preferDark ? '#636874' : '#828b95'), [bg, surface], 3, fg);
    const installed = entry?.fonts;
    return {
        id, origin: entry?.origin, name: entry?.name ?? '', variant, dark: preferDark, bg, surface, surface2, fg, muted, accent, border,
        accentFg: ensureContrast(color(scheme['accent-fg'], fg), [accent], 4.5),
        focus: ensureContrast(accent, backgrounds, 3, fg),
        ok: ensureContrast(color(scheme.ok, preferDark ? '#8ff0a4' : '#186845'), backgrounds, 4.5, fg),
        warn: ensureContrast(color(scheme.warn, preferDark ? '#f5c211' : '#855900'), backgrounds, 4.5, fg),
        danger: ensureContrast(color(scheme.danger, preferDark ? '#ff938c' : '#a32933'), backgrounds, 4.5, fg),
        error: ensureContrast(color(scheme.error, preferDark ? '#ffa348' : '#994500'), backgrounds, 4.5, fg),
        radius: entry?.radius?.card ?? 8,
        controlRadius: entry?.radius?.control ?? 6,
        borderWidth: entry?.border === 'strong' ? 2 : 1,
        bodyFamily: resolveFont(installed?.body, families),
        displayFamily: resolveFont(installed?.display, families),
        monoFamily: resolveFont(installed?.mono, families, entry ? 'monospace' : ''),
        compatibleMaterials: entry ? Array.from(entry.effects.compatibleMaterials ?? ['opaque']) : materials,
        preferredMaterial: entry ? entry.effects.material : 'system',
        opacity: entry?.effects.opacity?.[variant] ?? 0.88,
        texture: entry?.effects.texture ?? 'none',
        motion: entry?.effects.motion ?? 'interaction',
        particleCount: entry?.effects.particleCount ?? 0,
        optical: entry?.optical ?? '',
    };
}

export function appliedMaterial(theme, requested, transparency, nativeFrosted) {
    if (!transparency)
        return 'opaque';
    const preferred = requested === 'system' ? theme.preferredMaterial : requested;
    const candidate = preferred === 'system' ? (nativeFrosted ? 'frosted-glass' : 'opaque') : preferred;
    if (Array.from(theme.compatibleMaterials).includes(candidate) && (candidate !== 'frosted-glass' || nativeFrosted))
        return candidate;
    if (candidate === 'frosted-glass' && theme.compatibleMaterials.includes('decorative-glass'))
        return 'decorative-glass';
    return Array.from(theme.compatibleMaterials).includes('translucent') ? 'translucent' : 'opaque';
}

export function optics(theme, material, decorated, ambient) {
    if (!decorated)
        return '';
    if (theme.optical === 'mesh' || theme.optical === 'pearlescent')
        return theme.optical;
    if (ambient && (theme.motion === 'gradient' || theme.motion === 'pulse'))
        return 'linear';
    return material === 'decorative-glass' || material === 'frosted-glass' ? 'glass' : '';
}

export function motionDuration(effects, active, systemDuration) {
    return !active || effects === 'off' || systemDuration <= 1 ? 0 : Math.min(systemDuration, 160);
}

function contrastFloor(theme, endpoints, minimum) {
    const background = channels(theme.bg);
    const inks = [theme.fg, theme.muted].map(ink => luminance(channels(ink)));
    const sufficient = amount => {
        const [minimum, maximum] = endpoints.map(endpoint => luminance(
            background.map((channel, index) => channel * amount + endpoint[index] * (1 - amount))));
        return inks.every(ink => (ink < minimum || ink > maximum) && ratio(ink, minimum) >= 4.5 && ratio(ink, maximum) >= 4.5);
    };
    for (let amount = minimum; amount < 1; amount += 0.01) {
        if (sufficient(amount))
            return amount;
    }
    return 1;
}

export function readingOpacity(theme) {
    // An opaque-by-default theme still needs visible transparency after a material override.
    const preferred = theme.preferredMaterial === 'opaque' ? 0.84 : theme.opacity;
    return contrastFloor(theme, [[0, 0, 0], [1, 1, 1]], Math.min(1, Math.max(0.72, preferred)));
}

export function decorationVeil(theme, tint, optics, texture) {
    if (!optics && !texture)
        return 0;
    // Bound overlapping optical highlights and ink marks over either desktop endpoint.
    const opticalCoverage = optics === 'mesh' ? 0.58 : optics === 'pearlescent' ? 0.36 : optics ? 0.31 : 0;
    const coverage = 1 - (1 - opticalCoverage) * (texture ? 0.65 : 1);
    const base = channels(theme.bg);
    const endpoints = [0, 1].map(extreme => base.map(channel =>
        (channel * tint + extreme * (1 - tint)) * (1 - coverage) + extreme * coverage));
    return contrastFloor(theme, endpoints, 0);
}

export {resolveFont};
