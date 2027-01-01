// Proyecciones cartográficas de la esfera local (Stellarium-compatible):
// - 'orthographic': vista exterior ortográfica (por defecto, compatible hacia atrás).
// - 'stereographic': conforme (conserva ángulos y círculos, ideal para planetario).
// - 'fisheye': azimutal equidistante (cúpula 180° cenital).
// - 'hammer': Hammer-Aitoff de igual área (mapa de cielo completo).
// El azimut crece del norte al este.
const rad = Math.PI / 180;

export type SkyProjectionMode = 'orthographic' | 'stereographic' | 'fisheye' | 'hammer';

export function projectSky(
    azimuth: number,
    altitude: number,
    rotation: number,
    tilt: number,
    mode: SkyProjectionMode = 'orthographic',
) {
    const a = (azimuth + rotation) * rad;
    const h = altitude * rad;
    const t = tilt * rad;
    const north = Math.cos(a) * Math.cos(h);
    const up = Math.sin(h);

    const sx = Math.sin(a) * Math.cos(h);
    const sy = -north * Math.sin(t) - up * Math.cos(t);
    const depth = up * Math.sin(t) - north * Math.cos(t);

    if (mode === 'orthographic') {
        return { x: sx, y: sy, depth };
    }

    if (mode === 'stereographic') {
        const denom = Math.max(0.08, 1 + depth);
        const scale = 1 / denom;
        return { x: sx * scale, y: sy * scale, depth };
    }

    if (mode === 'fisheye') {
        const c = Math.acos(Math.max(-1, Math.min(1, depth)));
        const sinC = Math.hypot(sx, sy);
        const k = sinC > 1e-6 ? c / (Math.PI * sinC) : 0;
        return { x: sx * k * 2, y: sy * k * 2, depth };
    }

    // Hammer-Aitoff equal-area
    const lon = Math.atan2(sx, Math.max(-1, Math.min(1, depth)));
    const lat = Math.asin(Math.max(-1, Math.min(1, -sy)));
    const cosLat = Math.cos(lat);
    const denom = Math.sqrt(Math.max(1e-6, 1 + cosLat * Math.cos(lon * 0.5)));
    return {
        x: (cosLat * Math.sin(lon * 0.5)) / denom,
        y: -(Math.sin(lat) * 0.5) / denom,
        depth,
    };
}

export function compassPoint(az: number) {
    const norm = ((az % 360) + 360) % 360;
    return ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'][Math.round(norm / 45) % 8];
}
