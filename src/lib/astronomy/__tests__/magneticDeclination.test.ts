import { describe, expect, it } from 'vitest';
import { computeMagneticDeclination } from '../magneticDeclination';

describe('computeMagneticDeclination', () => {
    const date = new Date('2025-06-01T00:00:00.000Z');

    it('returns finite values within [-180, 180] and correct rough sign for key cities', () => {
        const london = computeMagneticDeclination(51.5074, -0.1278, date);
        const ny = computeMagneticDeclination(40.7128, -74.006, date);
        const madrid = computeMagneticDeclination(40.4168, -3.7038, date);

        expect(Number.isFinite(london)).toBe(true);
        expect(Number.isFinite(ny)).toBe(true);
        expect(Number.isFinite(madrid)).toBe(true);

        // Signo correcto (este positivo en Londres/Madrid, oeste negativo en NY).
        // Nota C3: desviación actual ~0.6°–1.0° vs NOAA WMM2025.COF (n=12).
        expect(london).toBeGreaterThan(0);
        expect(london).toBeLessThan(4);
        expect(ny).toBeLessThan(-10);
        expect(ny).toBeGreaterThan(-15);
        expect(madrid).toBeGreaterThan(-1);
        expect(madrid).toBeLessThan(2.5);
    });

    it.todo('matches official NOAA WMM2025_TestValues.txt within 0.05° after importing literal WMM2025.COF (C3)');
});
