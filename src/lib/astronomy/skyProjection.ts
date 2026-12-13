// Proyección ortográfica de la esfera local. El azimut crece del norte al este.
// La profundidad distingue la cara del observador exterior de la cara posterior.
const rad = Math.PI / 180;
export function projectSky(azimuth: number, altitude: number, rotation: number, tilt: number) {
    const a = (azimuth + rotation) * rad;
    const h = altitude * rad;
    const t = tilt * rad;
    const north = Math.cos(a) * Math.cos(h);
    const up = Math.sin(h);
    return {
        x: Math.sin(a) * Math.cos(h),
        y: -north * Math.sin(t) - up * Math.cos(t),
        depth: up * Math.sin(t) - north * Math.cos(t),
    };
}

export function compassPoint(az: number) {
    return ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'][Math.round((az + 360) / 45) % 8];
}
