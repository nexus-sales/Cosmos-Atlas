import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { GET } from './route';

describe('GET /api/gaia', () => {
    afterEach(() => vi.restoreAllMocks());

    it('rejects missing coordinates without contacting ESA', async () => {
        const fetchSpy = vi.spyOn(globalThis, 'fetch');
        const response = await GET(new NextRequest('http://localhost/api/gaia'));
        expect(response.status).toBe(400);
        await expect(response.json()).resolves.toEqual({ error: 'Coordenadas ICRS no válidas.' });
        expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('rejects blank coordinates without contacting ESA', async () => {
        const fetchSpy = vi.spyOn(globalThis, 'fetch');
        const response = await GET(new NextRequest('http://localhost/api/gaia?ra=&dec='));
        expect(response.status).toBe(400);
        expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('retries once on transient ESA Gaia 503 and returns parsed CSV rows', async () => {
        const csv = [
            'source_id,ra,dec,phot_g_mean_mag,bp_rp,pmra,pmdec',
            '508749600756814080,29.070019,62.197918,7.18,3.92,-15.4,8.8',
        ].join('\n');

        const fetchSpy = vi.spyOn(globalThis, 'fetch')
            .mockResolvedValueOnce(new Response('<html>503</html>', { status: 503, headers: { 'Content-Type': 'text/html' } }))
            .mockResolvedValueOnce(new Response(csv, { status: 200, headers: { 'Content-Type': 'text/csv' } }));

        const response = await GET(new NextRequest('http://localhost/api/gaia?ra=26.06&dec=61.87&radius=1.5&mag=15.35&limit=4380'));
        expect(response.status).toBe(200);
        expect(fetchSpy).toHaveBeenCalledTimes(2);
        const body = await response.json() as { sources: Array<{ sourceId: string }> };
        expect(body.sources).toHaveLength(1);
        expect(body.sources[0].sourceId).toBe('508749600756814080');
    });
});
