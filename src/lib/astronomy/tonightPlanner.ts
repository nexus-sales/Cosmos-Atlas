import * as Astronomy from 'astronomy-engine';
import { sightLine, type HorizonPoint } from './horizonProfile';
import { equToHor } from './transforms';

export interface PlanningTarget {
    id: string;
    name: string;
    ra: number;
    dec: number;
    mag: number;
    kind: 'star' | 'dso';
    type?: string;
}

export interface PlannerBreakdown {
    duration: number;
    altitude: number;
    moon: number;
    darkness: number;
    target: number;
}

export interface PlannedTarget extends PlanningTarget {
    score: number;
    rating: 'excelente' | 'bueno' | 'difícil' | 'no visible';
    maxAltitude: number;
    bestTime: Date;
    windowStart: Date | null;
    windowEnd: Date | null;
    observableMinutes: number;
    moonSeparation: number;
    moonIllumination: number;
    breakdown: PlannerBreakdown;
    reason: string;
    curve: readonly NightSample[];
    samples: readonly NightSample[];
}

export interface NightPlan {
    start: Date;
    end: Date;
    astronomicalStart: Date | null;
    astronomicalEnd: Date | null;
    targets: PlannedTarget[];
}

const STEP_MINUTES = 5;
export const MIN_ALTITUDE = 25;
const MINUTE = 60_000;

export interface NightSample {
    time: Date;
    altitude: number;
    azimuth: number;
    terrain: number;
    clear: boolean;
    dark: boolean;
    useful: boolean;
}

export function positionAt(
    target: { ra: number; dec: number }, location: { lat: number; lon: number },
    profile: HorizonPoint[], time: Date,
) {
    const { alt, az } = equToHor(target.ra, target.dec, location.lat, location.lon, time);
    return { time, altitude: alt, azimuth: az, ...sightLine(alt, az, profile) };
}

// Buscar la mejor altura dentro de la franja continua más larga.
// Afinamos los bordes a un minuto, sin atribuir otro intervalo a la última muestra.
export function bestWindow(samples: NightSample[], at: (time: Date) => NightSample, resolution = MINUTE) {
    let best: { start: Date; end: Date; peak: NightSample; minutes: number } | null = null;
    for (let i = 0; i < samples.length; i++) {
        if (!samples[i].useful) continue;
        const first = i;
        let peak = samples[i];
        while (samples[i + 1]?.useful) {
            i++;
            if (samples[i].altitude > peak.altitude) peak = samples[i];
        }
        let start = samples[first].time;
        let end = samples[i].time;
        for (const direction of [-1, 1]) {
            const edge = direction < 0 ? first : i;
            if (!samples[edge + direction]) continue;
            const limit = Math.abs(samples[edge + direction].time.getTime() - samples[edge].time.getTime());
            for (let ms = resolution; ms < limit; ms += resolution) {
                const point = at(new Date(samples[edge].time.getTime() + direction * ms));
                if (!point.useful) break;
                if (direction < 0) start = point.time;
                else end = point.time;
                if (point.altitude > peak.altitude) peak = point;
            }
        }
        const minutes = (end.getTime() - start.getTime()) / MINUTE;
        if (minutes > (best?.minutes ?? 0)) best = { start, end, peak, minutes };
    }
    return best;
}

function clamp01(value: number) {
    return Math.max(0, Math.min(1, value));
}

function angularSeparation(raA: number, decA: number, raB: number, decB: number) {
    const toRad = Math.PI / 180;
    const a = decA * toRad;
    const b = decB * toRad;
    const delta = (raA - raB) * toRad;
    return Math.acos(Math.max(-1, Math.min(1, Math.sin(a) * Math.sin(b) + Math.cos(a) * Math.cos(b) * Math.cos(delta)))) / toRad;
}

export function sunAltitude(date: Date, observer: Astronomy.Observer) {
    const eq = Astronomy.Equator(Astronomy.Body.Sun, date, observer, true, true);
    return Astronomy.Horizon(date, observer, eq.ra, eq.dec, 'normal').altitude;
}

export function nightBounds(date: Date) {
    const start = new Date(date);
    if (date.getHours() < 9) start.setDate(start.getDate() - 1);
    start.setHours(18, 0, 0, 0);
    const end = new Date(start);
    end.setDate(end.getDate() + 1);
    end.setHours(9, 0, 0, 0);
    return { start, end };
}

function formatDuration(minutes: number) {
    const hours = Math.floor(minutes / 60);
    const mins = minutes % 60;
    return hours ? `${hours} h ${mins ? `${mins} min` : ''}`.trim() : `${mins} min`;
}

export function buildNightPlan(
    date: Date,
    location: { lat: number; lon: number },
    bortleScale: number,
    inputTargets: readonly PlanningTarget[],
    profile: HorizonPoint[] = [],
): NightPlan {
    const { start, end } = nightBounds(date);
    const observer = new Astronomy.Observer(location.lat, location.lon, 0);
    const sampleTimes: Date[] = [];
    for (let time = start.getTime(); time <= end.getTime(); time += STEP_MINUTES * 60_000) sampleTimes.push(new Date(time));
    const sunCache = new Map<number, boolean>();
    const isDark = (time: Date) => {
        const ms = time.getTime();
        if (!sunCache.has(ms)) sunCache.set(ms, sunAltitude(time, observer) <= -18);
        return sunCache.get(ms)!;
    };
    const darkness = sampleTimes.map(isDark);
    const astronomicalIndices = darkness.flatMap((dark, index) => dark ? [index] : []);
    const moonIllumination = Astronomy.Illumination(Astronomy.Body.Moon, new Date((start.getTime() + end.getTime()) / 2)).phase_fraction * 100;

    const targets = inputTargets.map((target): PlannedTarget => {
        const at = (time: Date): NightSample => {
            const { altitude, azimuth, terrain, clear } = positionAt(target, location, profile, time);
            const dark = isDark(time);
            return { time, altitude, azimuth, terrain, clear, dark,
                useful: dark && clear && altitude >= MIN_ALTITUDE };
        };
        const samples = sampleTimes.map(at);
        const curve = samples.filter((_, i) => i % (30 / STEP_MINUTES) === 0);
        const window = bestWindow(samples, at);
        const peak = window?.peak ?? samples.reduce((best, point) => point.altitude > best.altitude ? point : best);
        const moonEq = Astronomy.Equator(Astronomy.Body.Moon, peak.time, observer, true, true);
        const moonSeparation = angularSeparation(target.ra, target.dec, moonEq.ra * 15, moonEq.dec);
        const observableMinutes = window?.minutes ?? 0;
        const breakdown: PlannerBreakdown = {
            duration: 35 * clamp01(observableMinutes / 240),
            altitude: 25 * clamp01((peak.altitude - MIN_ALTITUDE) / 50),
            moon: 20 * clamp01(1 - (moonIllumination / 100) * clamp01((60 - moonSeparation) / 50)),
            darkness: 10 * clamp01((10 - bortleScale) / 9),
            target: 10 * clamp01((target.kind === 'star' ? 5 - target.mag : 11 - target.mag) / (target.kind === 'star' ? 6 : 10)),
        };
        const score = observableMinutes === 0 ? Math.min(24, Math.round(breakdown.altitude + breakdown.moon / 2)) : Math.round(Object.values(breakdown).reduce((sum, value) => sum + value, 0));
        const rating = observableMinutes === 0 ? 'no visible' : score >= 78 ? 'excelente' : score >= 58 ? 'bueno' : 'difícil';
        const windowStart = window?.start ?? null;
        const windowEnd = window?.end ?? null;
        const reason = observableMinutes
            ? `${formatDuration(observableMinutes)} desde ${MIN_ALTITUDE}°, máximo de la franja ${Math.round(peak.altitude)}° y Luna a ${Math.round(moonSeparation)}°.`
            : `Sin franja despejada desde ${MIN_ALTITUDE}° en noche astronómica.`;
        return { ...target, score, rating, maxAltitude: peak.altitude, bestTime: peak.time, windowStart, windowEnd, observableMinutes, moonSeparation, moonIllumination, breakdown, reason, curve, samples };
    }).sort((a, b) => b.score - a.score || b.maxAltitude - a.maxAltitude);

    return {
        start, end,
        astronomicalStart: astronomicalIndices.length ? sampleTimes[astronomicalIndices[0]] : null,
        astronomicalEnd: astronomicalIndices.length ? sampleTimes[astronomicalIndices.at(-1)!] : null,
        targets,
    };
}

// Refinar el primer instante al otro lado del horizonte en cada cruce detectado.
export function findCrossings(samples: readonly NightSample[], clearAt: (time: Date) => boolean, resolution = MINUTE) {
    const crossings: { time: Date; clear: boolean }[] = [];
    for (let i = 1; i < samples.length; i++) {
        const { time, clear } = samples[i];
        if (samples[i - 1].clear === clear) continue;
        let ms = samples[i - 1].time.getTime() + resolution;
        while (ms < time.getTime() && clearAt(new Date(ms)) !== clear) ms += resolution;
        crossings.push({ time: new Date(ms), clear });
    }
    return crossings;
}
