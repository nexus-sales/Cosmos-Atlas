import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { GET } from './route';

describe('GET /api/horizon-profile', () => {
    afterEach(() => vi.restoreAllMocks());

    it('rejects missing coordinates without contacting Open-Meteo', async () => {
        const fetchSpy = vi.spyOn(globalThis, 'fetch');
        const response = await GET(new NextRequest('http://localhost/api/horizon-profile'));
        expect(response.status).toBe(400);
        await expect(response.json()).resolves.toEqual({ error: 'Coordenadas WGS84 no válidas.' });
        expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('rejects blank coordinates without contacting Open-Meteo', async () => {
        const fetchSpy = vi.spyOn(globalThis, 'fetch');
        const response = await GET(new NextRequest('http://localhost/api/horizon-profile?lat=&lon='));
        expect(response.status).toBe(400);
        expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('rounds coordinates sent to Open-Meteo to at most 3 decimals (~110 m)', async () => {
        const requestedUrls: string[] = [];
        vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
            const url = new URL(String(input));
            requestedUrls.push(String(input));
            const count = (url.searchParams.get('latitude') ?? '').split(',').filter(Boolean).length;
            return Response.json({ elevation: Array.from({ length: count }, () => 100) });
        });

        const response = await GET(new NextRequest('http://localhost/api/horizon-profile?lat=28.345678&lon=-16.345678'));
        expect(response.status).toBe(200);
        expect(requestedUrls.length).toBeGreaterThan(0);

        for (const rawUrl of requestedUrls) {
            const url = new URL(rawUrl);
            const lats = (url.searchParams.get('latitude') ?? '').split(',');
            const lons = (url.searchParams.get('longitude') ?? '').split(',');
            for (const coord of [...lats, ...lons]) {
                const dec = coord.split('.')[1] ?? '';
                expect(dec.length).toBeLessThanOrEqual(3);
            }
        }
    });
});
