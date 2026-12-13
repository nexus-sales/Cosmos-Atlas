import { describe, expect, it } from 'vitest';
import * as Astronomy from 'astronomy-engine';
import { twoline2satrec } from 'satellite.js';
import { buildTrack, initialSession, trackBounds, trackPoint, type OrbitalTarget } from '../domePlan';
import { resolveTrackedBody } from '../trackedBody';
import { buildNightPlan } from '../tonightPlanner';
import type { DSO } from '@/types/celestial';

const site = { lat: 28.30, lon: -16.30 };
const night = trackBounds('2026-12-13', 'night');
const target: DSO = { id: 'M42', name: 'Nebulosa de Orión', ra: 83.82, dec: -5.39, kind: 'dso',
    mag: 4, type: 'nebula', desc: '', color: '#ffffff' };
const body = (name: string) => resolveTrackedBody(name, night.start, site, [])!;

describe('Bóveda con reloj común', () => {
    it('mantiene los criterios del planificador para una noche de cielo profundo', () => {
        const profile = [0,90,180,270].map(azimuth => ({ azimuth, altitude: 6 }));
        const plan = buildNightPlan(night.start, site, 4, [{ ...target, kind: 'dso' }], profile).targets[0];
        const track = buildTrack(target, site, profile, night);
        expect(track.samples).toEqual(plan.samples);
        expect(track.peak.time).toEqual(plan.bestTime);
        expect(track.window?.start).toEqual(plan.windowStart);
        expect(track.window?.end).toEqual(plan.windowEnd);
    });
    it('compara posiciones topocéntricas de la Luna y los planetas en las mismas horas', () => {
        const observer = new Astronomy.Observer(site.lat, site.lon, 0);
        const moon = buildTrack(body('Luna'), site, [], night);
        const jupiter = buildTrack(body('Júpiter'), site, [], night);
        expect(moon.samples.map(p => p.time)).toEqual(jupiter.samples.map(p => p.time));
        for (const p of [moon.samples[0], moon.samples[89], moon.samples.at(-1)!]) {
            const eq = Astronomy.Equator(Astronomy.Body.Moon, p.time, observer, true, true);
            const hor = Astronomy.Horizon(p.time, observer, eq.ra, eq.dec, 'normal');
            expect(p.altitude).toBeCloseTo(hor.altitude, 7);
            expect(p.azimuth).toBeCloseTo(hor.azimuth, 7);
        }
    });
    it('abre el Sol en el día civil y excluye la noche de su franja', () => {
        const sun = body('Sol');
        const session = initialSession(sun, new Date(2026, 11, 13, 3));
        expect(session).toMatchObject({ day: '2026-12-13', period: 'day' });
        const daily = buildTrack(sun, site, [], trackBounds(session.day, session.period));
        expect(daily.window).toBeTruthy();
        expect(daily.samples.filter(p => p.useful).every(p => p.altitude > 0 && !p.dark)).toBe(true);
        expect(daily.crossings).toHaveLength(2);
    });
    it('cambia la fecha local sin alterar la noche de madrugada', () => {
        expect(initialSession(target, new Date(2027, 0, 1, 3)).day).toBe('2026-12-31');
        expect(trackBounds('2028-02-29', 'night').end).toEqual(new Date(2028, 2, 1, 9));
        expect(trackBounds('2026-03-28', 'night').end.getHours()).toBe(9);
    });
    it('recalcula la órbita del cometa al mover el reloj', () => {
        const comet = body('Halley');
        const track = buildTrack(comet, site, [], night);
        const end = trackPoint(comet, site, [], night.end);
        expect(end.ra).not.toBeCloseTo(comet.ra, 5);
        expect(track.samples.at(-1)?.altitude).toBeCloseTo(end.altitude, 7);
    });
    it('muestra pasos de la ISS en la fecha del TLE y bloquea fechas fuera de vigencia', () => {
        const satrec = twoline2satrec(
            '1 25544U 98067A   19156.50900463  .00003075  00000-0  59442-4 0  9992',
            '2 25544  51.6433  59.2583 0008217  16.4489 347.6017 15.51174618173442');
        const iss: OrbitalTarget = { name: 'ISS', kind: 'satellite', key: 'iss',
            orbit: { name: 'ISS', key: 'iss', epoch: new Date('2019-06-05T12:12:58Z'), satrec } };
        const plan = buildTrack(iss, site, [], trackBounds('2019-06-05', 'night'));
        expect(plan.crossings.length).toBeGreaterThan(1);
        for (const c of plan.crossings) {
            expect(trackPoint(iss, site, [], c.time).clear).toBe(c.clear);
            expect(trackPoint(iss, site, [], new Date(c.time.getTime() - 1000)).clear).not.toBe(c.clear);
        }
        expect(() => buildTrack(iss, site, [], night)).toThrow(/vigencia/);
    });
});
