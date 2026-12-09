// Cached vector decoration for the presets in lib/core/themeEffects.js.
export function paintTexture(ctx, theme, width, height) {
    const preset = theme.texture;
    const print = preset === 'paper' || preset === 'grain';
    ctx.strokeStyle = print || preset === 'strokes' ? theme.fg : theme.accent;
    ctx.fillStyle = ctx.strokeStyle;
    ctx.globalAlpha = preset === 'strokes' ? (theme.dark ? 0.28 : 0.22)
        : theme.dark ? (print ? 0.20 : 0.16) : 0.12;
    ctx.lineWidth = preset === 'strokes' ? 1.5 : 1;
    ctx.beginPath();
    const line = (x, y, toX, toY) => {
        ctx.moveTo(x, y);
        ctx.lineTo(toX, toY);
    };

    switch (preset) {
    case 'paper':
    case 'grain':
        for (let index = 0; index < 240; index++) {
            const x = (index * 73 % 997) / 997 * width;
            const y = (index * 127 % 991) / 991 * height;
            ctx.fillRect(x, y, preset === 'paper' ? 9 : 1, 1);
        }
        if (preset === 'paper') {
            ctx.globalAlpha *= 0.7;
            for (let y = 16; y < Math.min(height, 1024); y += 32)
                line(8, y, width - 8, y);
        }
        break;
    case 'scanlines':
    case 'grid': {
        if (theme.id === 'isometric') {
            const offset = width * Math.tan(Math.PI / 6);
            for (let y = -offset; y < Math.min(height + offset, 2400 - offset); y += 24) {
                line(0, y, width, y + offset);
                line(width, y, 0, y + offset);
            }
            break;
        }
        const gap = preset === 'grid' ? 24 : 6;
        for (let y = 0; y < Math.min(height, gap * 100); y += gap)
            line(0, y + 0.5, width, y + 0.5);
        if (preset === 'grid') {
            for (let x = 0; x < Math.min(width, gap * 100); x += gap)
                line(x + 0.5, 0, x + 0.5, height);
        }
        break;
    }
    case 'botanical':
        for (let index = 0; index < 8; index++) {
            const x = index % 2 ? width - 20 : 20;
            const y = (index + 0.5) / 8 * height;
            ctx.moveTo(x, y + 14);
            ctx.bezierCurveTo(x - 12, y + 2, x - 2, y - 8, x + 8, y - 9);
            ctx.bezierCurveTo(x + 12, y + 1, x + 6, y + 9, x, y + 14);
            line(x, y + 14, x + 4, y - 3);
        }
        break;
    case 'strokes':
        for (let index = 0; index < 8; index++) {
            const y = (index + 0.5) / 8 * height;
            const offset = index % 2 ? 6 : -4;
            ctx.moveTo(4, y);
            ctx.lineTo(width * 0.27, y + offset);
            ctx.lineTo(width * 0.62, y - offset * 0.6);
            ctx.lineTo(width - 5, y + offset * 0.3);
            line(6, y + 3, width * 0.32, y + offset + 2);
        }
        break;
    case 'chamfer': {
        const corner = Math.min(20, width / 4, height / 4);
        ctx.moveTo(0, corner);
        ctx.lineTo(corner, 0.5);
        ctx.lineTo(width - corner, 0.5);
        ctx.lineTo(width, corner);
        ctx.moveTo(0, height - corner);
        ctx.lineTo(corner, height - 0.5);
        ctx.lineTo(width - corner, height - 0.5);
        ctx.lineTo(width, height - corner);
        break;
    }
    default:
        return;
    }
    ctx.stroke();
}

export function paintOptics(ctx, preset, palette, width, height, tint) {
    if (!preset)
        return;
    if (preset === 'mesh') {
        const centers = [[0.20, 0.15], [0.80, 0.50], [0.45, 0.88]];
        centers.forEach(([x, y], index) => {
            const centerX = x * width;
            const centerY = y * height;
            const gradient = ctx.createRadialGradient(centerX, centerY, 0, centerX, centerY,
                Math.max(width, height) * 0.65);
            gradient.addColorStop(0, tint(palette[index], 0.25));
            gradient.addColorStop(1, tint(palette[index], 0));
            ctx.fillStyle = gradient;
            ctx.fillRect(0, 0, width, height);
        });
        return;
    }

    const foil = preset === 'pearlescent';
    const gradient = foil ? ctx.createLinearGradient(0, height * 0.1, width, height * 0.9)
        : ctx.createLinearGradient(0, 0, 0, height);
    if (foil) {
        for (let index = 0; index < 7; index++)
            gradient.addColorStop(index / 6, tint(palette[index % palette.length], index % 2 ? 0.25 : 0.13));
    } else {
        gradient.addColorStop(0, tint(palette[0], preset === 'glass' ? 0.15 : 0.23));
        gradient.addColorStop(1, tint(palette[0], 0));
    }
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);
    ctx.beginPath();
    if (foil) {
        ctx.strokeStyle = '#22ffffff';
        ctx.lineWidth = 2;
        for (let index = 0; index < 3; index++) {
            ctx.moveTo(width * index / 3, 0);
            ctx.lineTo(width * (index / 3 + 0.35), height);
        }
    } else if (preset === 'glass') {
        ctx.strokeStyle = '#50ffffff';
        ctx.lineWidth = 1;
        ctx.moveTo(0, 0.5);
        ctx.lineTo(width, 0.5);
    }
    ctx.stroke();
}
