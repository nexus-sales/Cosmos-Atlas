import { toRad, toDeg, gmstDeg } from './time';
import * as THREE from 'three';

// Reusable scratch objects to avoid per-call allocations in hot loops
const _precM1 = new THREE.Matrix4();
const _precM2 = new THREE.Matrix4();
const _precM3 = new THREE.Matrix4();
const _precTmp = new THREE.Matrix4();
const _precVec = new THREE.Vector3();
const _horVec = new THREE.Vector3();
const _horEuler = new THREE.Euler();

/**
 * Calculates the Precession Matrix to convert equatorial Cartesian coordinates
 * (X = vernal equinox, Y = RA 6h, Z = North Celestial Pole) from J2000 to Current Epoch.
 * Uses IAU 1976 (Lieske) precession constants with Three.js active right-handed rotations:
 * P = Rz(+z) * Ry(-theta) * Rz(+zeta).
 */
export function getPrecessionMatrix(date: Date): THREE.Matrix4 {
    const jd = (date.getTime() / 86400000) + 2440587.5;
    const T = (jd - 2451545.0) / 36525.0; // Julian Centuries since J2000

    // Precession angles in arcseconds (IAU 1976 / Lieske)
    const zeta = (2306.2181 * T + 0.30188 * T * T + 0.017998 * T * T * T) / 3600;
    const z = (2306.2181 * T + 1.09468 * T * T + 0.018203 * T * T * T) / 3600;
    const theta = (2004.3109 * T - 0.42665 * T * T - 0.041833 * T * T * T) / 3600;

    // Convert to radians (active Three.js signs match passive Lieske P = Rz(-z)*Ry(theta)*Rz(-zeta))
    const rZeta = toRad(zeta);
    const rZ = toRad(z);
    const rTheta = toRad(theta);

    _precM1.makeRotationZ(rZeta);
    _precM2.makeRotationY(-rTheta);
    _precM3.makeRotationZ(rZ);

    return new THREE.Matrix4().multiplyMatrices(_precM3, _precTmp.multiplyMatrices(_precM2, _precM1));
}

/**
 * Corrects RA and Dec (degrees) for IAU 1976 Precession (J2000 -> date).
 */
export function applyPrecession(ra: number, dec: number, date: Date): { ra: number; dec: number } {
    const matrix = getPrecessionMatrix(date);
    const d = toRad(dec);
    const r = toRad(ra);
    const cosD = Math.cos(d);

    // Standard right-handed equatorial vector (X = vernal equinox, Y = RA 6h, Z = NCP)
    _precVec.set(
        cosD * Math.cos(r),
        cosD * Math.sin(r),
        Math.sin(d)
    );

    _precVec.applyMatrix4(matrix);

    const newDec = toDeg(Math.asin(Math.max(-1, Math.min(1, _precVec.z))));
    let newRA = toDeg(Math.atan2(_precVec.y, _precVec.x));
    if (newRA < 0) newRA += 360;

    return { ra: newRA, dec: newDec };
}

/**
 * Standard atmospheric refraction correction using Saemundsson's formula
 * with a smooth linear fade-out between 0° and -5° to avoid pops below the horizon.
 * @param h true altitude in degrees
 * @returns corrected (apparent) altitude in degrees
 */
export function applyRefraction(h: number): number {
    if (h < -5) return h;

    // Formula from Saemundsson (1986) for altitude in degrees
    // R = 1.02 / tan(h + 10.3 / (h + 5.11)) arcmin
    const R = 1.02 / Math.tan(toRad(h + 10.3 / (h + 5.11))) / 60.0;

    if (h < 0) {
        const weight = Math.max(0, Math.min(1, (h + 5) / 5));
        return h + (R * weight);
    }

    return h + R;
}

export function equToHor(ra: number, dec: number, lat: number, lon: number, date: Date) {
    // 1. Correct for Precession (J2000 -> Current Epoch)
    const { ra: raEpoch, dec: decEpoch } = applyPrecession(ra, dec, date);

    const lst = ((gmstDeg(date) + lon) % 360 + 360) % 360;
    const ha = toRad(((lst - raEpoch) % 360 + 360) % 360);
    const d = toRad(decEpoch);
    const l = toRad(lat);

    const sinAlt = Math.sin(d) * Math.sin(l) + Math.cos(d) * Math.cos(l) * Math.cos(ha);
    let alt = toDeg(Math.asin(Math.max(-1, Math.min(1, sinAlt))));

    const denom = Math.cos(toRad(alt)) * Math.cos(l);
    let az = 0;
    if (Math.abs(denom) > 1e-8) {
        const cosAz = (Math.sin(d) - sinAlt * Math.sin(l)) / denom;
        az = toDeg(Math.acos(Math.max(-1, Math.min(1, cosAz))));
        if (Math.sin(ha) > 0) az = 360 - az;
    }

    // 2. Apply atmospheric refraction
    alt = applyRefraction(alt);

    return { alt, az };
}

/**
 * Converts Equatorial coordinates (RA, Dec) to 3D Cartesian coordinates (x, y, z)
 * on a sphere of a given radius.
 */
export function equatorialTo3D(ra: number, dec: number, radius: number): [number, number, number] {
    const phi = toRad(90 - dec);   // Colatitude
    const theta = toRad(90 - ra);  // RA creciente hacia el Este (+X) visto desde dentro

    return [
        radius * Math.sin(phi) * Math.cos(theta),
        radius * Math.cos(phi),
        radius * Math.sin(phi) * Math.sin(theta)
    ];
}

export function equatorialToHorizontal3D(
    ra: number,
    dec: number,
    lat: number,
    lst: number,
    radius: number,
): [number, number, number] {
    const [x, y, z] = equatorialTo3D(ra, dec, radius);
    _horVec.set(x, y, z);
    _horEuler.set(toRad(lat - 90), toRad(-lst), 0, 'XYZ');
    _horVec.applyEuler(_horEuler);
    return [_horVec.x, _horVec.y, _horVec.z];
}
