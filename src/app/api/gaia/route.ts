import { NextRequest, NextResponse } from 'next/server';
import { checkRateLimit, isAllowedOrigin, rateLimitResponse } from '@/lib/server/rateLimit';
import { readTextWithLimit, sanitizeErrorMessage } from '@/lib/server/fetchLimit';

export const runtime = 'nodejs';

interface GaiaSource {
    sourceId: string;
    healpix8: number;
    ra: number;
    dec: number;
    mag: number;
    bpRp: number | null;
    pmRa: number | null;
    pmDec: number | null;
}

const CACHE_TTL_MS = 30 * 60_000;
const MAX_CACHE_ENTRIES = 96;
const MAX_INFLIGHT = 16;
const MAX_RESPONSE_BYTES = 3_000_000;
const cache = new Map<string, { expires: number; sources: GaiaSource[] }>();
const inflight = new Map<string, Promise<GaiaSource[]>>();
const ESA_TAP = 'https://gea.esac.esa.int/tap-server/tap/sync';

function numeric(value: string | null, fallback: number) {
    if (value === null || value.trim() === '') return fallback;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
}

function nullable(value: string | undefined) {
    if (!value) return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Cuantiza coordenadas ICRS en una celda espacial estable (aprox. HEALPix grueso
 * según radio de consulta) para que pequeños desplazamientos compartan caché.
 */
function skyTileKey(ra: number, dec: number, radius: number, mag: number, limit: number): string {
    const cellDeg = Math.max(0.25, radius * 0.25);
    const decBand = Math.round(dec / cellDeg);
    const cosDec = Math.max(0.15, Math.cos((dec * Math.PI) / 180));
    const raStep = cellDeg / cosDec;
    const raBin = Math.round(ra / raStep) % Math.max(1, Math.round(360 / raStep));
    const radiusBucket = Math.ceil(radius * 4) / 4;
    const magBucket = Math.ceil(mag * 2) / 2;
    const limitBucket = Math.min(6000, Math.ceil(limit / 1000) * 1000);
    return `t:${decBand}:${raBin}:r${radiusBucket.toFixed(2)}:m${magBucket.toFixed(1)}:l${limitBucket}`;
}

function getCachedLru(key: string): { sources: GaiaSource[]; stale: boolean } | null {
    const hit = cache.get(key);
    if (!hit) return null;
    // Refrescar recencia LRU
    cache.delete(key);
    cache.set(key, hit);
    return { sources: hit.sources, stale: hit.expires <= Date.now() };
}

function setCachedLru(key: string, sources: GaiaSource[]) {
    cache.delete(key);
    cache.set(key, { expires: Date.now() + CACHE_TTL_MS, sources });
    if (cache.size > MAX_CACHE_ENTRIES) {
        const oldest = cache.keys().next().value;
        if (oldest) cache.delete(oldest);
    }
}

function parseCsv(csv: string): GaiaSource[] {
    return csv.trim().split(/\r?\n/).slice(1).flatMap((line) => {
        const columns = line.split(',').map((value) => value.replace(/^"|"$/g, '').trim());
        if (columns.length < 4 || !/^\d+$/.test(columns[0])) return [];
        const sourceId = columns[0];
        return [{
            sourceId,
            // Gaia source_id embeds nested HEALPix; order 8 divisor = 2^(59 - 2*8).
            healpix8: Number(BigInt(sourceId) / BigInt('8796093022208')),
            ra: Number(columns[1]),
            dec: Number(columns[2]),
            mag: Number(columns[3]),
            bpRp: nullable(columns[4]),
            pmRa: nullable(columns[5]),
            pmDec: nullable(columns[6]),
        }];
    }).filter((source) => Number.isFinite(source.ra) && Number.isFinite(source.dec) && Number.isFinite(source.mag));
}

const TRANSIENT_STATUSES = new Set([429, 502, 503, 504]);

async function queryEsaTap(ra: number, dec: number, radius: number, mag: number, limit: number): Promise<GaiaSource[]> {
    const query = `SELECT TOP ${limit} source_id,ra,dec,phot_g_mean_mag,bp_rp,pmra,pmdec FROM gaiadr3.gaia_source_lite WHERE 1=CONTAINS(POINT('ICRS',ra,dec),CIRCLE('ICRS',${ra.toFixed(6)},${dec.toFixed(6)},${radius.toFixed(4)})) AND phot_g_mean_mag >= 7.1 AND phot_g_mean_mag < ${mag.toFixed(2)} ORDER BY phot_g_mean_mag`;
    const body = new URLSearchParams({ REQUEST: 'doQuery', LANG: 'ADQL', FORMAT: 'csv', QUERY: query });
    const deadline = AbortSignal.timeout(25_000);

    let lastStatus = 0;
    for (let attempt = 0; attempt < 2; attempt++) {
        if (attempt > 0) {
            await new Promise((resolve) => setTimeout(resolve, 650 + Math.floor(Math.random() * 250)));
        }
        const response = await fetch(ESA_TAP, {
            method: 'POST',
            body,
            signal: AbortSignal.any([deadline, AbortSignal.timeout(15_000)]),
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
                'User-Agent': 'CosmosAtlas/3.6 (educational planetarium)',
            },
            cache: 'no-store',
        });
        if (!response.ok) {
            lastStatus = response.status;
            await response.body?.cancel().catch(() => undefined);
            if (TRANSIENT_STATUSES.has(response.status) && attempt === 0 && !deadline.aborted) {
                continue;
            }
            throw new Error(`Gaia TAP HTTP ${response.status}`);
        }
        const contentType = response.headers.get('content-type') ?? '';
        if (contentType.includes('text/html')) {
            await response.body?.cancel().catch(() => undefined);
            throw new Error('Gaia TAP returned unexpected HTML');
        }
        return parseCsv(await readTextWithLimit(response, MAX_RESPONSE_BYTES));
    }
    throw new Error(`Gaia TAP HTTP ${lastStatus}`);
}

export async function GET(request: NextRequest) {
    if (!isAllowedOrigin(request)) {
        return NextResponse.json({ error: 'forbidden origin' }, { status: 403 });
    }
    const params = request.nextUrl.searchParams;
    const ra = numeric(params.get('ra'), NaN);
    const dec = numeric(params.get('dec'), NaN);
    const radius = Math.min(10, Math.max(0.15, numeric(params.get('radius'), 2)));
    const mag = Math.min(17, Math.max(8, numeric(params.get('mag'), 12)));
    const limit = Math.min(6000, Math.max(100, Math.round(numeric(params.get('limit'), 2000))));
    if (!Number.isFinite(ra) || !Number.isFinite(dec) || ra < 0 || ra >= 360 || dec < -90 || dec > 90) {
        return NextResponse.json({ error: 'Coordenadas ICRS no válidas.' }, { status: 400 });
    }

    const key = skyTileKey(ra, dec, radius, mag, limit);
    const cached = getCachedLru(key);
    if (cached && !cached.stale) {
        return NextResponse.json({ release: 'Gaia DR3', epoch: 2016, cached: true, tile: key, sources: cached.sources }, {
            headers: { 'Cache-Control': 'public, max-age=600, stale-while-revalidate=3600' },
        });
    }

    const rateLimit = await checkRateLimit(request, { namespace: 'gaia', max: 60, windowMs: 10 * 60_000 });
    if (!rateLimit.ok) return rateLimitResponse(rateLimit);

    let pending = inflight.get(key);
    if (!pending) {
        if (inflight.size >= MAX_INFLIGHT) {
            return NextResponse.json({ error: 'Servicio Gaia ocupado temporalmente. Reintenta en unos segundos.' }, { status: 503 });
        }
        const queryLimit = Math.min(6000, Math.ceil(limit / 1000) * 1000);
        pending = queryEsaTap(ra, dec, radius, mag, queryLimit)
            .then((sources) => {
                setCachedLru(key, sources);
                return sources;
            })
            .finally(() => {
                inflight.delete(key);
            });
        inflight.set(key, pending);
    }

    try {
        const sources = (await pending).slice(0, limit);
        return NextResponse.json({ release: 'Gaia DR3', epoch: 2016, cached: false, tile: key, sources }, {
            headers: { 'Cache-Control': 'public, max-age=600, stale-while-revalidate=3600', 'X-Astronomy-Source': 'ESA Gaia Archive TAP' },
        });
    } catch (error) {
        console.warn('[gaia] upstream failed:', sanitizeErrorMessage(error));
        if (cached) {
            return NextResponse.json({ release: 'Gaia DR3', epoch: 2016, cached: true, stale: true, tile: key, sources: cached.sources }, {
                headers: { 'Cache-Control': 'public, max-age=60, stale-while-revalidate=1800', 'X-Astronomy-Source': 'Gaia stale cache' },
            });
        }
        const message = error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')
            ? 'Tiempo de espera agotado consultando Gaia.'
            : 'El archivo Gaia no está disponible temporalmente.';
        return NextResponse.json({ error: message }, { status: 503 });
    }
}
