import { describe, expect, it } from 'vitest';
import * as Astronomy from 'astronomy-engine';
import { COMETS } from '@/data/comets';
import { buildSolarSystemTarget, SOLAR_SYSTEM_EPHEMERIS } from '@/lib/solarSystem';
import { isTrackedBody, mergeLiveData, resolveTrackedBody, trackedComets, trackedEquatorial } from '../trackedBody';
import { angularSeparationDeg } from '../starIdentification';

const observer = { lat: 28.3, lon: -16.3 };
const evening = new Date('2026-12-13T18:00:00Z');
const morning = new Date('2026-12-14T06:00:00Z');

describe('Selección y seguimiento de cuerpos móviles', () => {
    it('coincide con la efeméride de la fecha en búsqueda, ficha y recorrido', () => {
        for (const [name, { body }] of Object.entries(SOLAR_SYSTEM_EPHEMERIS)) {
            const location = new Astronomy.Observer(observer.lat, observer.lon, 0);
            const eq = Astronomy.Equator(body, evening, location, true, true);
            const sky = Astronomy.Horizon(evening, location, eq.ra, eq.dec, 'normal');
            const selected = resolveTrackedBody(name, evening, observer, []);
            expect(selected).toMatchObject({ name, kind: 'planet', ra: eq.ra * 15, dec: eq.dec });
            expect(selected?.symbol).toBeTruthy();
            expect(trackedEquatorial(name, evening, observer)).toEqual({ ra: selected?.ra, dec: selected?.dec });
            const target = buildSolarSystemTarget(name, evening, observer.lat, observer.lon, []);
            expect(target?.alt).toBeCloseTo(sky.altitude, 8);
            expect(target?.az).toBeCloseTo(sky.azimuth, 8);
        }
    });

    it('actualiza la posición lunar con el tiempo y la ubicación', () => {
        const first = trackedEquatorial('Luna', evening, observer)!;
        const second = trackedEquatorial('Luna', morning, observer)!;
        expect(angularSeparationDeg(first, second)).toBeGreaterThan(5);
        expect(trackedEquatorial('Luna', evening, { lat: 0, lon: 180 })).not.toEqual(first);
        expect(resolveTrackedBody('Jupiter', evening, observer, [])?.name).toBe('Júpiter');
    });

    it('identifica cometas por designación y nombre sin duplicar la entrada local al actualizar', () => {
        const comet = COMETS.find(c => c.id === 'C2023A3')!;
        const before = trackedEquatorial(comet.name, evening, observer);
        expect(before).toEqual(trackedEquatorial('C/2023 A3', evening, observer));
        expect(before).not.toEqual(trackedEquatorial(comet.name, morning, observer));
        const updated = mergeLiveData([{
            pdes: 'C/2023 A3', name: 'C/2023 A3', ...comet.elements!, i: 55, per: null, M1: null,
        }]);
        expect(updated).toHaveLength(COMETS.length);
        const initial = trackedComets.getState();
        try {
            trackedComets.setState(updated, true);
            const after = trackedEquatorial(comet.name, evening, observer);
            expect(after).not.toEqual(before);
            const target = resolveTrackedBody('C/2023 A3', evening, observer, []);
            expect(target).toMatchObject({ name: comet.name, kind: 'planet', symbol: '☄️', ...after });
        } finally {
            trackedComets.setState(initial, true);
        }
        expect(trackedEquatorial(comet.name, evening, observer)).toEqual(before);
    });

    it('mantiene separados los objetivos fijos y satélites y rechaza fechas inválidas', () => {
        for (const name of ['M42', 'Vega', 'ISS', 'Tiangong', 'constructor', '']) {
            expect(isTrackedBody(name)).toBe(false);
            expect(trackedEquatorial(name, evening, observer)).toBeNull();
            expect(resolveTrackedBody(name, evening, observer, [])).toBeNull();
        }
        expect(isTrackedBody('Halley')).toBe(true);
        expect(trackedEquatorial('Luna', new Date(NaN), observer)).toBeNull();
        expect(resolveTrackedBody('1P', new Date(NaN), observer, [])).toBeNull();
    });
});
