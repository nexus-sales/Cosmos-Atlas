import { describe, expect, it } from 'vitest';
import { getDailyEventsSummary } from '../dailyEvents';

describe('getDailyEventsSummary', () => {
    it('returns non-null rise/set events quickly for Canarias summer solstice (2026-06-24T12:00Z)', () => {
        const date = new Date('2026-06-24T12:00:00.000Z');
        const observer = { lat: 28.3, lon: -16.3 };

        const start = Date.now();
        const { events } = getDailyEventsSummary(date, observer);
        const elapsedMs = Date.now() - start;

        // Antes de C2/P2 tardaba ~26 s y devolvía null en los 14 ortos/ocasos.
        expect(elapsedMs).toBeLessThan(2000);

        const sunrise = events.find((e) => e.id === 'sunrise');
        const sunset = events.find((e) => e.id === 'sunset');
        const moonrise = events.find((e) => e.id === 'moonrise');
        const moonset = events.find((e) => e.id === 'moonset');

        expect(sunrise).toBeDefined();
        expect(sunset).toBeDefined();
        expect(moonrise).toBeDefined();
        expect(moonset).toBeDefined();

        // Valores verificados contra astronomy-engine direction=+1/-1, limitDays=1 (auditorias/contable.md, 2027-01-01):
        // sunrise ≈ 2026-06-25T06:09:45Z, sunset ≈ 2026-06-24T20:05:50Z (pendiente de contraste externo USNO/IGN).
        expect(sunrise!.time.toISOString().slice(0, 16)).toBe('2026-06-25T06:09');
        expect(sunset!.time.toISOString().slice(0, 16)).toBe('2026-06-24T20:05');

        const planetRises = events.filter((e) => e.type === 'rise' && e.object !== 'Sol' && e.object !== 'Luna');
        const planetSets = events.filter((e) => e.type === 'set' && e.object !== 'Sol' && e.object !== 'Luna');
        expect(planetRises.length).toBeGreaterThanOrEqual(4);
        expect(planetSets.length).toBeGreaterThanOrEqual(4);
    });
});
