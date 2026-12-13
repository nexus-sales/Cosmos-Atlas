import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { validatedTle, loadSatelliteOrbit, orbitValidAt, satelliteAt } from '../satelliteTracks';
import { equatorialToHorizontal3D } from '../transforms';
import { getLST, toRad } from '../time';

// Registro histórico del README de satellite.js. El reloj se fija a su época
// y todas las descargas se simulan solo en estas pruebas.
const tle = [
    'ISS (ZARYA)',
    '1 25544U 98067A   19156.50900463  .00003075  00000-0  59442-4 0  9992',
    '2 25544  51.6433  59.2583 0008217  16.4489 347.6017 15.51174618173442',
].join('\r\n');
const epoch = new Date('2019-06-05T12:12:58.000Z');
const hour = 3_600_000;
const location = { lat: 28.3, lon: -16.3 };
const fetchTle = vi.fn();
const cache = new Map<string, string>();

beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(epoch);
    cache.clear();
    vi.stubGlobal('localStorage', {
        getItem: (key: string) => cache.get(key) ?? null,
        setItem: (key: string, value: string) => cache.set(key, value),
    });
    fetchTle.mockReset().mockImplementation(async () => new Response(tle));
    vi.stubGlobal('fetch', fetchTle);
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
});

describe('Órbitas en la bóveda exterior', () => {
    it('extrae un registro válido del boletín y rechaza datos de otra estación o época', () => {
        expect(validatedTle('25544', 'Registro anterior\n' + tle + '\nRegistro siguiente')).toMatch(/^ISS\n1 25544/);
        expect(() => validatedTle('48274', tle)).toThrow(/ausente/);
        vi.setSystemTime(+epoch - 24 * hour);
        expect(() => validatedTle('25544', tle)).toThrow(/ventana/);
    });

    it('coincide con la dirección de la cámara y distingue Sol de sombra aunque esté bajo el horizonte', async () => {
        const orbit = await loadSatelliteOrbit('iss');
        expect(fetchTle).toHaveBeenCalledWith('/api/tle/iss', expect.anything());
        expect(orbit.epoch).toEqual(epoch);
        const point = satelliteAt(orbit, location, epoch);
        expect(point.alt).toBeCloseTo(-4.6705, 3);
        expect(point.az).toBeCloseTo(177.3541, 3);
        expect(point.rangeKm).toBeCloseTo(2885.627, 2);
        expect(point.sunlit).toBe(true);
        expect(satelliteAt(orbit, location, new Date(+epoch + hour)).sunlit).toBe(false);

        const [x, y, z] = equatorialToHorizontal3D(point.ra, point.dec, location.lat, getLST(epoch, location.lon), 1);
        const alt = toRad(point.alt), az = toRad(point.az);
        expect(x).toBeCloseTo(Math.cos(alt) * Math.sin(az), 7);
        expect(y).toBeCloseTo(Math.sin(alt), 7);
        expect(z).toBeCloseTo(-Math.cos(alt) * Math.cos(az), 7);
    });

    it('evita propagar más de 72 horas antes o después del instante orbital', async () => {
        const orbit = await loadSatelliteOrbit('iss');
        for (const sign of [-1, 1]) {
            expect(orbitValidAt(orbit, new Date(+epoch + sign * 72 * hour))).toBe(true);
            const expired = new Date(+epoch + sign * (72 * hour + 1));
            expect(orbitValidAt(orbit, expired)).toBe(false);
            expect(() => satelliteAt(orbit, location, expired)).toThrow(/72 horas/);
        }
        expect(() => satelliteAt(orbit, { lat: NaN, lon: 0 }, epoch)).toThrow(/ubicación/);
    });

    it('valida NORAD y las sumas de control antes de guardar', async () => {
        await expect(loadSatelliteOrbit('desconocido')).rejects.toThrow(/desconocido/);
        expect(fetchTle).not.toHaveBeenCalled();
        await expect(loadSatelliteOrbit('hubble')).rejects.toThrow(/no son válidos/);
        fetchTle.mockResolvedValueOnce(new Response(tle.replace('51.6433', '51.6432')));
        await expect(loadSatelliteOrbit('iss')).rejects.toThrow(/no son válidos/);
        expect(cache.size).toBe(0);
    });

    it('rechaza datos antiguos aunque la fecha de descarga sea reciente', async () => {
        vi.setSystemTime(+epoch + 80 * hour);
        cache.set('cosmos-atlas-tle-iss', JSON.stringify({ text: tle, ts: Date.now() }));
        await expect(loadSatelliteOrbit('iss')).rejects.toThrow(/desactualizada/);
        expect(fetchTle).toHaveBeenCalledTimes(1);
    });

    it('reutiliza una caché comprobada sin red y deja de usarla al caducar', async () => {
        await loadSatelliteOrbit('iss');
        await loadSatelliteOrbit('iss');
        expect(fetchTle).toHaveBeenCalledTimes(1);
        fetchTle.mockResolvedValue(new Response(null, { status: 502 }));
        vi.setSystemTime(+epoch + 3 * hour);
        await expect(loadSatelliteOrbit('iss')).resolves.toMatchObject({ epoch });
        expect(fetchTle).toHaveBeenCalledTimes(2);
        vi.setSystemTime(+epoch + 49 * hour);
        await expect(loadSatelliteOrbit('iss')).rejects.toThrow(/conexión/);
    });

    it('respeta la cancelación y no guarda una respuesta tardía', async () => {
        const controller = new AbortController();
        const loading = loadSatelliteOrbit('iss', controller.signal);
        controller.abort();
        await expect(loading).rejects.toMatchObject({ name: 'AbortError' });
        await expect(loadSatelliteOrbit('iss', controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
        expect(cache.size).toBe(0);
        expect(fetchTle).toHaveBeenCalledTimes(1);
    });
});
