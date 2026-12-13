import * as Astronomy from 'astronomy-engine';
import type { DSO, Observer, Planet, Star } from '@/types/celestial';
import { SOLAR_SYSTEM_EPHEMERIS } from '@/lib/solarSystem';
import { trackedEquatorial } from './trackedBody';
import { orbitValidAt, satelliteAt, type SatelliteOrbit } from './satelliteTracks';
import { equToHor } from './transforms';
import { sightLine, type HorizonPoint } from './horizonProfile';
import { bestWindow, findCrossings, MIN_ALTITUDE, nightBounds, sunAltitude, type NightSample } from './tonightPlanner';

export type SkyObject = Star | DSO | Planet;
export type OrbitalTarget = { kind: 'satellite'; name: string; key: string; orbit?: SatelliteOrbit };
export type TrackTarget = SkyObject | OrbitalTarget;
export type Period = 'night' | 'day';
export interface DomeSession {
    objects: TrackTarget[];
    active: number;
    day: string;
    period: Period;
    instant?: number;
    view?: { rotation: number; tilt: number; zoom: number };
}

export const palette = ['#69f5db', '#c4a6ff', '#ffa68b'];
export const trackId = (obj: TrackTarget) => obj.kind === 'satellite' ? 'sat:' + obj.key :
    'id' in obj ? 'dso:' + obj.id : (obj.kind ?? 'star') + ':' + obj.name;
const pad = (x: number) => String(x).padStart(2, '0');
export const localDate = (d: Date) => [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join('-');

export function initialSession(object: TrackTarget, date: Date): DomeSession {
    const solar = object.kind === 'planet' && object.name === 'Sol';
    return { objects: [object], active: 0, period: solar ? 'day' : 'night',
        day: localDate(solar ? date : nightBounds(date).start) };
}

// Los límites se construyen como horas civiles. En una noche de cambio horario
// el reloj avanza por instantes reales, sin omitir ni inventar una hora.
export function trackBounds(day: string, period: Period) {
    const start = new Date(day + (period === 'night' ? 'T18:00:00' : 'T00:00:00'));
    const end = new Date(start);
    end.setDate(end.getDate() + 1);
    end.setHours(period === 'night' ? 9 : 0, 0, 0, 0);
    return { start, end };
}

export function movingHorizontal(name: string, observer: Observer, time: Date) {
    const eq = trackedEquatorial(name, time, observer);
    if (!eq) throw new Error('No hay coordenadas disponibles para ' + name + ' en esta fecha.');
    if (!Object.hasOwn(SOLAR_SYSTEM_EPHEMERIS, name)) {
        return { ...eq, ...equToHor(eq.ra, eq.dec, observer.lat, observer.lon, time) };
    }
    const hor = Astronomy.Horizon(time, new Astronomy.Observer(observer.lat, observer.lon, 0), eq.ra / 15, eq.dec, 'normal');
    return { ...eq, alt: hor.altitude, az: hor.azimuth };
}

function coordinates(object: TrackTarget, observer: Observer, time: Date) {
    if (object.kind === 'satellite') {
        if (!object.orbit) throw new Error('Falta la órbita del satélite.');
        return satelliteAt(object.orbit, observer, time);
    }
    if (object.kind === 'planet') return movingHorizontal(object.name, observer, time);
    const { ra, dec } = object;
    return { ra, dec, ...equToHor(ra, dec, observer.lat, observer.lon, time) };
}

export function trackPoint(object: TrackTarget, observer: Observer, profile: HorizonPoint[], time: Date) {
    const coords = coordinates(object, observer, time);
    const { alt: altitude, az: azimuth, ra, dec } = coords;
    if (![altitude, azimuth, ra, dec].every(Number.isFinite)) throw new Error('Posición no disponible para esta fecha.');
    const orbit = 'rangeKm' in coords && 'sunlit' in coords ? { range: Number(coords.rangeKm), sunlit: Boolean(coords.sunlit) } : null;
    return { time, altitude, azimuth, ra, dec, orbit, ...sightLine(altitude, azimuth, profile) };
}

export function trackRule(object: TrackTarget) {
    if (object.kind === 'satellite') return { height: 10, sun: -6, label: 'Desde 10°, satélite iluminado y Sol bajo −6°.' };
    if (object.kind === 'planet' && Object.hasOwn(SOLAR_SYSTEM_EPHEMERIS, object.name)) {
        if (object.name === 'Sol') return { height: 0, sun: 90, label: 'Trayectoria diurna sobre el horizonte local.' };
        if (object.name === 'Luna') return { height: 15, sun: 0, label: 'Luna desde 15° con el Sol bajo el horizonte.' };
        if (['Venus', 'Mercurio'].includes(object.name)) return { height: 5, sun: -4, label: 'Desde 5° con el Sol bajo −4°.' };
        if (!['Urano', 'Neptuno'].includes(object.name)) return { height: 15, sun: -6, label: 'Desde 15° con el Sol bajo −6°.' };
    }
    return { height: MIN_ALTITUDE, sun: -18, label: 'Desde 25° en noche astronómica.' };
}

export function buildTrack(object: TrackTarget, observer: Observer, profile: HorizonPoint[],
    bounds: ReturnType<typeof trackBounds>, solarCache: Map<number, number> = new Map()) {
    const start = bounds.start.getTime(), end = bounds.end.getTime();
    const orbital = object.kind === 'satellite';
    if (orbital && (!object.orbit || !orbitValidAt(object.orbit, bounds.start) || !orbitValidAt(object.orbit, bounds.end))) {
        throw new Error('Órbita fuera de vigencia. Elige un periodo dentro de las 72 h anteriores o posteriores a la época orbital.');
    }
    const site = new Astronomy.Observer(observer.lat, observer.lon, 0);
    const rule = trackRule(object);
    const at = (time: Date): NightSample => {
        const { altitude, azimuth, terrain, clear, orbit } = trackPoint(object, observer, profile, time);
        const ms = time.getTime();
        // Bajo el horizonte no hace falta calcular el Sol para cada punto de un paso.
        if (orbital && !clear) return { time, altitude, azimuth, terrain, clear, dark: false, useful: false };
        if (!solarCache.has(ms)) solarCache.set(ms, sunAltitude(time, site));
        const sun = solarCache.get(ms)!;
        return { time, altitude, azimuth, terrain, clear, dark: sun <= -18,
            useful: clear && altitude >= rule.height && sun <= rule.sun && (orbit?.sunlit ?? true) };
    };
    const resolution = orbital ? 1000 : 60000;
    const step = orbital ? 10000 : 300000;
    const samples: NightSample[] = [];
    for (let ms = start; ms <= end; ms += step) samples.push(at(new Date(ms)));
    const window = bestWindow(samples, at, resolution);
    const peak = window?.peak ?? samples.reduce((a, b) => a.altitude >= b.altitude ? a : b);
    const crossings = findCrossings(samples, time => at(time).clear, resolution);
    return { object, samples, window, peak, crossings, rule };
}

export type DomeTrack = ReturnType<typeof buildTrack>;
export type TrackPoint = ReturnType<typeof trackPoint>;
