import { createStore } from 'zustand/vanilla';
import { COMETS, getCometPosition, getCometMagnitude, type Comet } from '@/data/comets';
import { normalizeCatalogName, type SolarSystemBody } from '@/data/solarSystemCatalog';
import { buildSolarSystemTarget, getSolarSystemPosition, SOLAR_SYSTEM_EPHEMERIS } from '@/lib/solarSystem';
import type { CometLiveData } from '@/app/api/comets/route';
import type { OrbitalElements } from './cometOrbits';
import type { Planet } from '@/types/celestial';

type Location = { lat: number; lon: number };

// Una sola instantánea de elementos orbitales para mapa, búsqueda y recorrido.
// El mapa la sustituye de forma atómica si la ruta de JPL devuelve datos.
export const trackedComets = createStore<Comet[]>(() => COMETS);

export function bodyKey(value: string) {
    return normalizeCatalogName(value).replace(/[\s/]+/g, '');
}

const planetaryNames = new Map(Object.keys(SOLAR_SYSTEM_EPHEMERIS).map(name => [bodyKey(name), name]));

export function mergeLiveData(live: CometLiveData[]): Comet[] {
    const base = new Map(COMETS.map(c => [bodyKey(c.id), c]));
    for (const l of live) {
        const key = bodyKey(l.pdes);
        if (!key || ![l.e, l.q, l.i, l.om, l.w, l.tp].every(Number.isFinite) || l.q <= 0 || l.e < 0 || l.tp <= 0) continue;
        const elements: OrbitalElements = { e: l.e, q: l.q, i: l.i, om: l.om, w: l.w, tp: l.tp };
        const existing = base.get(key);
        if (existing) {
            base.set(key, { ...existing, elements, magnitude: l.M1 ?? existing.magnitude });
        } else {
            // Incluir la designación cuando varios cometas comparten descubridor.
            const name = l.name && bodyKey(l.name).startsWith(key) ? l.name : [l.pdes, l.name].filter(Boolean).join(' ');
            base.set(key, {
                id: l.pdes, name, designation: l.pdes, period: l.per ?? 0, perihelion: l.q,
                aphelion: l.e < 1 ? l.q * (1 + l.e) / (1 - l.e) : Infinity,
                inclination: l.i, eccentricity: l.e, magnitude: l.M1 ?? 10, color: '#aaddff',
                tailLength: 4, active: true, description: 'Cometa ' + l.pdes + '. Órbita estimada con elementos de JPL.',
                elements,
            });
        }
    }
    return [...base.values()];
}

function indexComets(comets: Comet[]) {
    const names = new Map<string, Comet>();
    for (const c of comets) {
        for (const alias of [c.name, c.id, c.designation, c.name.replace(/^Cometa /i, '')]) {
            names.set(bodyKey(alias), c);
        }
    }
    return names;
}

let cometIndex = indexComets(COMETS);
trackedComets.subscribe(comets => { cometIndex = indexComets(comets); });

export function isTrackedBody(name: string): boolean {
    const key = bodyKey(name);
    return planetaryNames.has(key) || cometIndex.has(key);
}

export function trackedEquatorial(name: string, time: Date, observer: Location): { ra: number; dec: number } | null {
    if (!Number.isFinite(time.getTime())) return null;
    const key = bodyKey(name);
    const planet = planetaryNames.get(key);
    const comet = cometIndex.get(key);
    try {
        const pos = planet ? getSolarSystemPosition(planet, time, observer)
            : comet?.elements ? getCometPosition(comet, time) : null;
        return pos && Number.isFinite(pos.ra) && Number.isFinite(pos.dec) ? { ra: pos.ra, dec: pos.dec } : null;
    } catch {
        return null;
    }
}

export function resolveTrackedBody(name: string, time: Date, observer: Location, bodies: SolarSystemBody[]): Planet | null {
    if (!Number.isFinite(time.getTime())) return null;
    const key = bodyKey(name);
    const planet = planetaryNames.get(key);
    if (planet) return buildSolarSystemTarget(planet, time, observer.lat, observer.lon, bodies);
    const comet = cometIndex.get(key);
    if (!comet?.elements) return null;
    const pos = getCometPosition(comet, time);
    if (![pos.ra, pos.dec, pos.distance].every(Number.isFinite)) return null;
    return {
        name: comet.name, symbol: '☄️', kind: 'planet', ra: pos.ra, dec: pos.dec, dist: pos.distance,
        mag: getCometMagnitude(comet, time), color: comet.color, desc: comet.description,
    };
}
