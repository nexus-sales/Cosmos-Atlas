// Se valida cada respuesta antes de almacenarla. Las estaciones espaciales
// pueden tener segmentos futuros, así que para ellas se intenta AMSAT primero.
import { validatedTle } from '@/lib/astronomy/satelliteTracks';
import { NextResponse } from 'next/server';
import { checkRateLimit, isAllowedOrigin, rateLimitResponse } from '@/lib/server/rateLimit';
import { readJsonWithLimit, readTextWithLimit } from '@/lib/server/fetchLimit';

const MAX_TLE_BYTES = 2_000_000;
const MAX_TLE_JSON_BYTES = 100_000;

const TLE_HEADERS = {
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'public, s-maxage=7200, stale-while-revalidate=3600',
};

/** Descarga TLE en formato texto plano desde celestrak */
async function fetchTlePlain(url: string, timeoutMs = 5000): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const res = await fetch(url, {
            signal: controller.signal,
            headers: {
                'User-Agent': 'CosmosAtlas/3.6 (educational planetarium; contact admin@nexus-sales.eu)',
                'Accept': 'text/plain,*/*',
            },
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const text = await readTextWithLimit(res, MAX_TLE_BYTES);
        if (text.split('\n').filter(l => l.trim()).length < 3) {
            throw new Error('Response too short to be valid TLE data');
        }
        return text;
    } finally {
        clearTimeout(timer);
    }
}

/**
 * Descarga TLE desde tle.ivanstanojevic.me (API JSON → convierte a formato TLE de texto).
 * Formato JSON: { name, line1, line2 }
 */
async function fetchTleIvanstanojevic(catnr: string, timeoutMs = 5000): Promise<string> {
    const url = `https://tle.ivanstanojevic.me/api/tle/${catnr}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const res = await fetch(url, {
            signal: controller.signal,
            headers: { 'User-Agent': 'CosmosAtlas/3.6 (educational planetarium)' },
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await readJsonWithLimit<{ name?: string; line1?: string; line2?: string }>(res, MAX_TLE_JSON_BYTES);
        if (!json.line1 || !json.line2) throw new Error('Missing line1/line2 in JSON response');
        // Reconstruct TLE text format
        const name = (json.name ?? `CATNR ${catnr}`).padEnd(24).slice(0, 24).trimEnd();
        return `${name}\n${json.line1}\n${json.line2}\n`;
    } finally {
        clearTimeout(timer);
    }
}

const bulletinUrl = 'https://www.amsat.org/tle/dailytle.txt';
let bulletin: { ts: number; data: Promise<string> } | undefined;

function dailyBulletin() {
    if (bulletin && Date.now() - bulletin.ts < 3600000) return bulletin.data;
    const data = fetchTlePlain(bulletinUrl).catch(err => {
        bulletin = undefined;
        throw err;
    });
    bulletin = { ts: Date.now(), data };
    return data;
}

export function createTleRouteHandler(catnr: string, label: string, cacheTtlMs = 2 * 3600 * 1000) {
    let cache: { ts: number; data: string } | null = null;
    let pending: Promise<{ data: string; source: string }> | null = null;

    const response = (data: string, source: string, stale = false) => new NextResponse(data, {
        headers: {
            ...TLE_HEADERS,
            'X-Astronomy-Source': source,
            ...(stale ? { 'X-Cache-Stale': 'true' } : {}),
        },
    });

    async function fetchFromSources(): Promise<{ data: string; source: string }> {
        const amsat = { name: 'amsat.org', get: dailyBulletin };
        const individual = { name: 'tle.ivanstanojevic.me', get: () => fetchTleIvanstanojevic(catnr) };
        const stations = catnr === '25544' || catnr === '48274';
        const sources = [
            ...(stations ? [amsat, individual] : [individual, amsat]),
            ...['celestrak.org', 'celestrak.com'].map(name => ({
                name, get: () => fetchTlePlain('https://' + name + '/NORAD/elements/gp.php?CATNR=' + catnr + '&FORMAT=tle'),
            })),
        ];
        for (const source of sources) {
            try {
                const text = validatedTle(catnr, await source.get());
                cache = { ts: Date.now(), data: text };
                return { data: text, source: source.name };
            } catch (err) {
                console.warn('[/api/tle/' + label + '] ' + source.name, (err as Error).message);
            }
        }
        throw new Error('all sources failed');
    }

    return async function GET(request: Request) {
        if (!isAllowedOrigin(request)) {
            return NextResponse.json({ error: 'forbidden origin' }, { status: 403 });
        }
        if (cache && Date.now() - cache.ts < cacheTtlMs) {
            return response(cache.data, 'server cache');
        }

        const limit = await checkRateLimit(request, { namespace: `tle-${label}`, max: 30, windowMs: 10 * 60_000 });
        if (!limit.ok) return rateLimitResponse(limit);

        if (!pending) {
            pending = fetchFromSources().finally(() => { pending = null; });
        }

        try {
            const result = await pending;
            return response(result.data, result.source);
        } catch {
            // Fallback stale-if-error: servir el último TLE válido en vez de devolver 502
            if (cache) {
                console.warn(`[/api/tle/${label}] serving stale cache after upstream failures`);
                return response(cache.data, 'stale cache', true);
            }
            console.error(`[/api/tle/${label}] all sources failed`);
            return NextResponse.json({ error: 'TLE fetch failed' }, { status: 502 });
        }
    };
}
