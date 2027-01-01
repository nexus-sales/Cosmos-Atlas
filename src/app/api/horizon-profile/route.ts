import { NextRequest, NextResponse } from 'next/server';
import { buildHorizonBands, buildHorizonProfile, destinationPoint, type TerrainSample } from '@/lib/astronomy/horizonProfile';
import { checkRateLimit, isAllowedOrigin, rateLimitResponse } from '@/lib/server/rateLimit';
import { readJsonWithLimit, sanitizeErrorMessage } from '@/lib/server/fetchLimit';

export const runtime = 'nodejs';

const OPEN_METEO_ELEVATION = 'https://api.open-meteo.com/v1/elevation';
const DISTANCES_KM = [0.5, 1, 2, 4, 8, 16, 32, 64];
const AZIMUTHS = Array.from({ length: 36 }, (_, index) => index * 10);
const MAX_INFLIGHT = 12;
const MAX_RESPONSE_BYTES = 500_000;
const DEADLINE_MS = 18_000;
type HorizonCacheValue = {
    expires: number;
    profile: ReturnType<typeof buildHorizonProfile>;
    bands: ReturnType<typeof buildHorizonBands>;
    observerElevationM: number;
};
const cache = new Map<string, HorizonCacheValue>();
const inflight = new Map<string, Promise<HorizonCacheValue>>();

async function fetchElevations(points: Array<{ lat: number; lon: number }>) {
    const elevations: number[] = [];
    const deadline = AbortSignal.timeout(DEADLINE_MS);
    for (let offset = 0; offset < points.length; offset += 100) {
        if (offset > 0) await new Promise((resolve) => setTimeout(resolve, 1_100));
        if (deadline.aborted) throw new Error('Elevation API deadline exceeded');
        const chunk = points.slice(offset, offset + 100);
        const query = new URLSearchParams({
            // Precisión de 3 decimales (~110 m), acorde a la malla GLO-90 (~90 m) y minimización de ubicación.
            latitude: chunk.map((point) => point.lat.toFixed(3)).join(','),
            longitude: chunk.map((point) => point.lon.toFixed(3)).join(','),
        });
        let response = await fetch(`${OPEN_METEO_ELEVATION}?${query}`, {
            signal: AbortSignal.any([deadline, AbortSignal.timeout(10_000)]),
        });
        if (response.status === 429 && !deadline.aborted) {
            await new Promise((resolve) => setTimeout(resolve, 2_500));
            response = await fetch(`${OPEN_METEO_ELEVATION}?${query}`, {
                signal: AbortSignal.any([deadline, AbortSignal.timeout(10_000)]),
            });
        }
        if (!response.ok) throw new Error(`Elevation API HTTP ${response.status}`);
        const payload = await readJsonWithLimit<{ elevation?: unknown[] }>(response, MAX_RESPONSE_BYTES);
        if (
            !Array.isArray(payload.elevation)
            || payload.elevation.length !== chunk.length
            || !payload.elevation.every((value): value is number => typeof value === 'number' && Number.isFinite(value))
        ) {
            throw new Error('Respuesta de elevación incompleta o no válida');
        }
        elevations.push(...payload.elevation);
    }
    return elevations;
}

export async function GET(request: NextRequest) {
    if (!isAllowedOrigin(request)) {
        return NextResponse.json({ error: 'forbidden origin' }, { status: 403 });
    }
    const latParam = request.nextUrl.searchParams.get('lat');
    const lonParam = request.nextUrl.searchParams.get('lon');
    const lat = latParam === null || latParam.trim() === '' ? NaN : Number(latParam);
    const lon = lonParam === null || lonParam.trim() === '' ? NaN : Number(lonParam);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
        return NextResponse.json({ error: 'Coordenadas WGS84 no válidas.' }, { status: 400 });
    }

    const roundedLat = Math.round(lat * 1000) / 1000;
    const roundedLon = Math.round(lon * 1000) / 1000;
    const key = `${roundedLat.toFixed(3)}:${roundedLon.toFixed(3)}`;
    const cached = cache.get(key);
    if (cached && cached.expires > Date.now()) {
        return NextResponse.json({
            source: 'Copernicus DEM GLO-90 / Open-Meteo',
            cached: true,
            profile: cached.profile,
            bands: cached.bands,
            observerElevationM: cached.observerElevationM,
        }, {
            headers: { 'Cache-Control': 'public, max-age=3600, stale-while-revalidate=86400' },
        });
    }

    const rateLimit = await checkRateLimit(request, { namespace: 'horizon', max: 12, windowMs: 10 * 60_000 });
    if (!rateLimit.ok) return rateLimitResponse(rateLimit);

    const sampleMeta = AZIMUTHS.flatMap((azimuth) => DISTANCES_KM.map((distanceKm) => ({ azimuth, distanceKm })));
    const coordinates = [
        { lat: roundedLat, lon: roundedLon },
        ...sampleMeta.map(({ azimuth, distanceKm }) => destinationPoint(roundedLat, roundedLon, azimuth, distanceKm)),
    ];

    try {
        let pending = inflight.get(key);
        if (!pending) {
            if (inflight.size >= MAX_INFLIGHT) {
                return NextResponse.json({ error: 'Servicio de relieve ocupado temporalmente.' }, { status: 503 });
            }
            pending = (async () => {
                const elevations = await fetchElevations(coordinates);
                const observerElevationM = elevations[0];
                const samples: TerrainSample[] = sampleMeta.map((meta, index) => ({ ...meta, elevationM: elevations[index + 1] }));
                const profile = buildHorizonProfile(observerElevationM, samples);
                const bands = buildHorizonBands(observerElevationM, samples, [2, 8, 32, 64]);
                const computed: HorizonCacheValue = { expires: Date.now() + 24 * 60 * 60_000, profile, bands, observerElevationM };
                cache.set(key, computed);
                if (cache.size > 32) cache.delete(cache.keys().next().value!);
                return computed;
            })().finally(() => {
                inflight.delete(key);
            });
            inflight.set(key, pending);
        }
        const entry = await pending;
        return NextResponse.json({
            source: 'Copernicus DEM GLO-90 / Open-Meteo',
            cached: false,
            profile: entry.profile,
            bands: entry.bands,
            observerElevationM: entry.observerElevationM,
        }, {
            headers: { 'Cache-Control': 'public, max-age=3600, stale-while-revalidate=86400' },
        });
    } catch (error) {
        console.warn('[horizon-profile] elevation lookup failed:', sanitizeErrorMessage(error));
        return NextResponse.json({ error: 'No se pudo calcular el relieve local.' }, { status: 503 });
    }
}
