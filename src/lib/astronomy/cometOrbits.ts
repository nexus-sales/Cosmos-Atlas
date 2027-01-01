/**
 * Kepler orbital mechanics for comets.
 * Computes geocentric RA/Dec from osculating orbital elements.
 *
 * References:
 *   - Meeus, "Astronomical Algorithms" ch. 33-35
 *   - Boulet, "Methods of Orbit Determination"
 */

import * as Astronomy from 'astronomy-engine';

const K = 0.01720209895; // Gaussian gravitational constant (AU, days, solar masses)
const DEG = Math.PI / 180;
const J2000_OBLIQUITY = 23.4392911 * DEG;

// ── Earth's heliocentric equatorial J2000 position (AU) ──────────────────────
function earthHelioEquatorialJ2000(jd: number): [number, number, number] {
    const date = new Date((jd - 2440587.5) * 86_400_000);
    const v = Astronomy.HelioVector(Astronomy.Body.Earth, date);
    return [v.x, v.y, v.z];
}

// ── Solve Kepler's equation ───────────────────────────────────────────────────
// Returns true anomaly ν (radians) and r (AU)
function solveKepler(
    e: number,
    q: number,
    dtDays: number   // time since perihelion in days
): { nu: number; r: number } {
    if (e < 0.98) {
        // Elliptic
        const a = q / (1 - e);
        const n = K / Math.pow(a, 1.5); // mean motion, rad/day
        let M = n * dtDays;
        // Normalise M to (-π, π)
        M = M - 2 * Math.PI * Math.round(M / (2 * Math.PI));
        let E = M;
        for (let k = 0; k < 60; k++) {
            const dE = (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
            E -= dE;
            if (Math.abs(dE) < 1e-10) break;
        }
        const nu = 2 * Math.atan2(Math.sqrt(1 + e) * Math.sin(E / 2), Math.sqrt(1 - e) * Math.cos(E / 2));
        const r = a * (1 - e * Math.cos(E));
        return { nu, r };
    } else if (e > 1.02) {
        // Hyperbolic
        const a = q / (e - 1);
        const n = K / Math.pow(a, 1.5);
        const M = n * Math.abs(dtDays);
        let H = Math.log(2 * M / e + 1.8);
        for (let k = 0; k < 60; k++) {
            const dH = (e * Math.sinh(H) - H - M) / (e * Math.cosh(H) - 1);
            H -= dH;
            if (Math.abs(dH) < 1e-10) break;
        }
        const nu = dtDays >= 0
            ? 2 * Math.atan(Math.sqrt((e + 1) / (e - 1)) * Math.tanh(H / 2))
            : -2 * Math.atan(Math.sqrt((e + 1) / (e - 1)) * Math.tanh(H / 2));
        const r = a * (e * Math.cosh(H) - 1);
        return { nu, r };
    } else {
        // Near-parabolic / parabolic (Barker's equation)
        const W = 3 * K / (Math.SQRT2 * Math.pow(q, 1.5)) * dtDays;
        const G = W / 2;
        const Y = Math.cbrt(G + Math.sqrt(G * G + 1));
        const nu = 2 * Math.atan(Y - 1 / Y);
        const r = q * (1 + Math.pow(Math.tan(nu / 2), 2));
        return { nu, r };
    }
}

// ── Main function ─────────────────────────────────────────────────────────────
export interface OrbitalElements {
    e: number;       // eccentricity
    q: number;       // perihelion distance, AU
    i: number;       // inclination, degrees
    om: number;      // longitude of ascending node Ω, degrees
    w: number;       // argument of perihelion ω, degrees
    tp: number;      // JD of perihelion passage
}

/**
 * Compute geocentric equatorial RA (degrees, 0-360) and Dec (degrees)
 * for a comet at a given Julian Date.
 */
export function cometRaDec(el: OrbitalElements, jd: number): { ra: number; dec: number; dist: number; r: number } {
    const dt = jd - el.tp;
    const { nu, r } = solveKepler(el.e, el.q, dt);

    // Heliocentric orbital-plane coords
    const x0 = r * Math.cos(nu);
    const y0 = r * Math.sin(nu);

    // Rotate to ecliptic heliocentric (Ω, i, ω)
    const cosΩ = Math.cos(el.om * DEG), sinΩ = Math.sin(el.om * DEG);
    const cosi = Math.cos(el.i * DEG),  sini = Math.sin(el.i * DEG);
    const cosω = Math.cos(el.w * DEG),  sinω = Math.sin(el.w * DEG);

    // P,Q direction cosines (standard ecliptic rotation)
    const Px =  cosΩ * cosω - sinΩ * sinω * cosi;
    const Py =  sinΩ * cosω + cosΩ * sinω * cosi;
    const Pz =  sinω * sini;
    const Qx = -cosΩ * sinω - sinΩ * cosω * cosi;
    const Qy = -sinΩ * sinω + cosΩ * cosω * cosi;
    const Qz =  cosω * sini;

    // Ecliptic heliocentric position
    const Xh = Px * x0 + Qx * y0;
    const Yh = Py * x0 + Qy * y0;
    const Zh = Pz * x0 + Qz * y0;

    // Convert heliocentric ecliptic (J2000) → heliocentric equatorial (J2000)
    const Xheq = Xh;
    const Yheq = Yh * Math.cos(J2000_OBLIQUITY) - Zh * Math.sin(J2000_OBLIQUITY);
    const Zheq = Yh * Math.sin(J2000_OBLIQUITY) + Zh * Math.cos(J2000_OBLIQUITY);

    // Earth's heliocentric equatorial J2000 position (AU, VSOP87 via astronomy-engine)
    const [Xe, Ye, Ze] = earthHelioEquatorialJ2000(jd);

    // Geocentric equatorial J2000 position
    const Xeq = Xheq - Xe;
    const Yeq = Yheq - Ye;
    const Zeq = Zheq - Ze;
    const dist = Math.sqrt(Xeq * Xeq + Yeq * Yeq + Zeq * Zeq);

    const ra = ((Math.atan2(Yeq, Xeq) * 180 / Math.PI) + 360) % 360;
    const dec = Math.asin(Math.max(-1, Math.min(1, Zeq / dist))) * 180 / Math.PI;

    return { ra, dec, dist, r };
}

/** Convert a JS Date to Julian Date */
export function toJD(date: Date): number {
    return date.getTime() / 86_400_000 + 2440587.5;
}
