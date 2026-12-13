import { describe, expect, it } from 'vitest';
import { sightLine } from '../horizonProfile';
import { compassPoint, projectSky } from '../skyProjection';
import { bestWindow, buildNightPlan, findCrossings, positionAt, type NightSample } from '../tonightPlanner';

const location = { lat: 28.3, lon: -16.3 };
const target = { id: 'M42', name: 'Nebulosa de Orión', ra: 83.82, dec: -5.39, kind: 'dso' as const, mag: 4 };
const night = new Date(2026, 11, 13, 19);
const profile = [{ azimuth: 0, altitude: 0 }, { azimuth: 100, altitude: 8 }, { azimuth: 110, altitude: 10 }];

describe('perfil local, guía y planificación', () => {
    it('explica el caso del informe y no confunde falta de relieve con cielo despejado', () => {
        expect(sightLine(6, 105, profile)).toMatchObject({ state: 'blocked', clear: false, terrain: 9 });
        expect(sightLine(9, 105, profile).clear).toBe(false);
        expect(sightLine(12, 105, profile).state).toBe('clear');
        expect(sightLine(-2, 105, profile).state).toBe('below');
        expect(sightLine(6, 105, [])).toMatchObject({ state: 'unknown', clear: true });
    });

    it('no recomienda un objetivo oculto por el relieve durante toda la noche', () => {
        const wall = [0, 120, 240].map(azimuth => ({ azimuth, altitude: 60 }));
        const normal = buildNightPlan(night, location, 4, [target]).targets[0];
        const blocked = buildNightPlan(night, location, 4, [target], wall).targets[0];
        expect(normal.observableMinutes).toBeGreaterThan(0);
        expect(blocked.observableMinutes).toBe(0);
        expect(blocked.windowStart).toBeNull();
        expect(blocked.samples.every(p => !p.clear)).toBe(true);
    });

    it('mantiene la noche después de medianoche y el máximo dentro del tramo recomendado', () => {
        const plan = buildNightPlan(new Date(2026, 11, 14, 2), location, 4, [target], profile);
        expect(plan.start.getDate()).toBe(13);
        const t = plan.targets[0];
        expect(t.windowStart).not.toBeNull();
        expect(t.bestTime.getTime()).toBeGreaterThanOrEqual(t.windowStart!.getTime());
        expect(t.bestTime.getTime()).toBeLessThanOrEqual(t.windowEnd!.getTime());
        expect(t.windowEnd!.getTime()).toBeLessThanOrEqual(plan.end.getTime());
        const p = positionAt(target, location, profile, t.bestTime);
        expect(p.clear).toBe(true);
        expect(p.altitude).toBeCloseTo(t.maxAltitude, 6);
    });

    it('afina el cruce al minuto y descarta máximos en otra franja o tras una montaña', () => {
        const at = (time: Date): NightSample => {
            const m = time.getUTCMinutes();
            const clear = (m >= 3 && m <= 11) || (m >= 19 && m <= 21);
            return { time, altitude: m === 15 ? 80 : 35 + m, azimuth: 40, terrain: clear ? 0 : 85, dark: true, clear, useful: clear };
        };
        const points = [0,5,10,15,20,25].map(m => at(new Date(m * 60_000)));
        const window = bestWindow(points, at)!;
        expect(window.minutes).toBe(8);
        expect(window.peak.time.getUTCMinutes()).toBe(11);
        expect(findCrossings(points, d => at(d).clear).map(c => [c.time.getUTCMinutes(), c.clear]))
            .toEqual([[3, true], [12, false], [19, true], [22, false]]);
    });
});

describe('bóveda exterior', () => {
    it('conserva el radio 3D tras cualquier giro', () => {
        for (const tilt of [9, 29, 87]) {
            const p = projectSky(183, -37, 127, tilt);
            expect(Math.hypot(p.x, p.y, p.depth)).toBeCloseTo(1, 10);
        }
    });
    it('sitúa el este a la derecha y el norte al fondo desde el sur', () => {
        expect(projectSky(90, 0, 0, 30).x).toBeCloseTo(1);
        expect(projectSky(0, 0, 0, 30).depth).toBeLessThan(0);
        expect(projectSky(0, 90, 0, 30).y).toBeLessThan(0);
        expect(compassPoint(359.9)).toBe('N');
        expect(compassPoint(225)).toBe('SO');
    });
});
