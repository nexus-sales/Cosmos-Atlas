import * as satellite from 'satellite.js';
import { Body, GeoVector, RotateVector, Rotation_EQJ_EQD } from 'astronomy-engine';
import type { Observer } from '@/types/celestial';

const SOURCES = [
    { key: 'iss', name: 'ISS', norad: '25544' },
    { key: 'hubble', name: 'Hubble', norad: '20580' },
    { key: 'tiangong', name: 'Tiangong', norad: '48274' },
    { key: 'noaa18', name: 'NOAA 18', norad: '28654' },
] as const;

type Source = typeof SOURCES[number];
export const SATELLITE_OPTIONS: readonly { key: string; name: string }[] = SOURCES;

export interface SatelliteOrbit {
    key: Source['key'];
    name: string;
    epoch: Date;
    satrec: satellite.SatRec;
}

const HOUR = 3_600_000;
// Política de planificación para órbitas bajas. Una maniobra puede invalidar
// la predicción antes de este límite, incluso con una descarga reciente.
const MAX_EPOCH_DELTA = 72 * HOUR;
const REFRESH_AFTER = 2 * HOUR;
const CACHE_TTL = 48 * HOUR;

export function orbitValidAt(orbit: SatelliteOrbit, time: Date): boolean {
    return Math.abs(time.getTime() - orbit.epoch.getTime()) <= MAX_EPOCH_DELTA;
}

function validLine(line: string, prefix: string): boolean {
    if (line.length !== 69 || !line.startsWith(prefix)) return false;
    let checksum = 0;
    for (const c of line.slice(0, 68)) {
        if (c === '-') checksum++;
        else if (c >= '0' && c <= '9') checksum += Number(c);
    }
    return String(checksum % 10) === line[68];
}

function parseOrbit(source: Source, text: string): SatelliteOrbit {
    const lines = text.split(/\r?\n/).map(line => line.trimEnd()).filter(Boolean);
    const invalid = new Error('Los datos orbitales de ' + source.name + ' no son válidos.');
    if (lines.length !== 3) throw invalid;
    const [, first, second] = lines;
    if (!validLine(first, '1 ' + source.norad) || !validLine(second, '2 ' + source.norad)) throw invalid;
    const satrec = satellite.twoline2satrec(first, second);
    const epoch = new Date(Math.round((satrec.jdsatepoch - 2440587.5) * 86_400_000));
    if (satrec.error || !Number.isFinite(epoch.getTime()) || !Number.isFinite(satrec.no) ||
        satrec.no <= 0 || !Number.isFinite(satrec.inclo) || !(satrec.ecco >= 0 && satrec.ecco < 1)) {
        throw invalid;
    }
    const orbit = { key: source.key, name: source.name, epoch, satrec };
    if (!orbitValidAt(orbit, new Date())) {
        throw new Error('La órbita de ' + source.name + ' está desactualizada. Se necesitan datos recientes.');
    }
    return orbit;
}

// El proxy y el cliente usan el mismo control de identidad, suma de control y fecha.
// Un boletín de AMSAT incluye varios registros. Solo devolver el NORAD solicitado.
export function validatedTle(norad: string, text: string) {
    const source = SOURCES.find(item => item.norad === norad);
    if (!source) throw new Error('Satélite desconocido.');
    const lines = text.split(/\r?\n/).map(line => line.trimEnd()).filter(Boolean);
    const i = lines.findIndex(line => line.startsWith('1 ' + norad));
    if (i < 0 || !lines[i + 1]) throw new Error('Satélite ausente del boletín.');
    const record = [source.name, lines[i], lines[i + 1]].join('\n') + '\n';
    const { epoch } = parseOrbit(source, record);
    // Reservar margen para toda la noche y evitar que el servidor guarde
    // en caché segmentos planificados para fechas futuras.
    const age = Date.now() - epoch.getTime();
    if (age < -6 * HOUR || age > 48 * HOUR) throw new Error('Época orbital fuera de la ventana de descarga.');
    return record;
}

// Compartimos las descargas del mapa. La edad de la entrada de caché y la
// época del TLE se comprueban por separado para descartar respuestas antiguas.
function readCache(source: Source, key: string) {
    try {
        const raw = localStorage.getItem(key);
        if (!raw) return;
        const { text, ts } = JSON.parse(raw);
        const age = Date.now() - ts;
        if (!Number.isFinite(ts) || age < 0 || age > CACHE_TTL) return;
        return { orbit: parseOrbit(source, text), age };
    } catch { /* Caché inaccesible, incompleta o caducada. */ }
}

export async function loadSatelliteOrbit(key: string, signal?: AbortSignal): Promise<SatelliteOrbit> {
    const source = SOURCES.find(s => s.key === key);
    if (!source) throw new Error('Satélite desconocido.');
    const cancelled = () => new DOMException('Consulta orbital cancelada.', 'AbortError');
    if (signal?.aborted) throw cancelled();
    const cacheKey = 'cosmos-atlas-tle-' + key;
    const cache = readCache(source, cacheKey);
    if (cache && cache.age < REFRESH_AFTER) return cache.orbit;

    const controller = new AbortController();
    const cancel = () => controller.abort();
    signal?.addEventListener('abort', cancel, { once: true });
    const timer = setTimeout(cancel, 21_000); // Hasta cuatro fuentes de cinco segundos.
    let text: string;
    try {
        const response = await fetch('/api/tle/' + key, { signal: controller.signal });
        if (!response.ok) throw new Error();
        text = await response.text();
    } catch {
        if (signal?.aborted) throw cancelled();
        if (cache && orbitValidAt(cache.orbit, new Date())) return cache.orbit;
        throw new Error('No se pudo actualizar la órbita de ' + source.name + '. Comprueba tu conexión.');
    } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', cancel);
    }
    if (signal?.aborted) throw cancelled();

    let orbit: SatelliteOrbit;
    try {
        orbit = parseOrbit(source, text);
    } catch (error) {
        if (cache && orbitValidAt(cache.orbit, new Date())) return cache.orbit;
        throw error;
    }
    if (cache && cache.orbit.epoch > orbit.epoch) return cache.orbit;
    try {
        localStorage.setItem(cacheKey, JSON.stringify({ text, ts: Date.now() }));
    } catch { /* La órbita también funciona sin almacenamiento local. */ }
    return orbit;
}

// Aproximación de sombra cilíndrica. Estar iluminado por el Sol por sí solo
// no garantiza que el objeto sea visible desde la ubicación del observador.
function isSunlit(position: satellite.EciVec3<number>, time: Date): boolean {
    const sun = RotateVector(Rotation_EQJ_EQD(time), GeoVector(Body.Sun, time, true));
    const { x, y, z } = position;
    const projection = (x * sun.x + y * sun.y + z * sun.z) / sun.Length();
    return projection >= 0 || x * x + y * y + z * z - projection ** 2 > satellite.constants.earthRadius ** 2;
}

export function satelliteAt(orbit: SatelliteOrbit, location: Observer, time: Date) {
    if (!orbitValidAt(orbit, time)) throw new Error('Elige una fecha dentro del margen de 72 horas de la época orbital.');
    if (!(Math.abs(location.lat) <= 90 && Math.abs(location.lon) <= 180)) {
        throw new Error('La ubicación del observador no es válida.');
    }
    const position = satellite.propagate(orbit.satrec, time)?.position;
    const invalid = 'No se pudo calcular la posición de ' + orbit.name + '.';
    if (!position || orbit.satrec.error) throw new Error(invalid);
    const observer = {
        latitude: satellite.degreesToRadians(location.lat),
        longitude: satellite.degreesToRadians(location.lon),
        height: 0,
    };
    const gmst = satellite.gstime(time);
    const look = satellite.ecfToLookAngles(observer, satellite.eciToEcf(position, gmst));
    // La cámara apunta desde el observador, no desde el centro terrestre.
    const origin = satellite.ecfToEci(satellite.geodeticToEcf(observer), gmst);
    const x = position.x - origin.x, y = position.y - origin.y, z = position.z - origin.z;
    const ra = (satellite.radiansToDegrees(Math.atan2(y, x)) + 360) % 360;
    const dec = satellite.radiansToDegrees(Math.atan2(z, Math.hypot(x, y)));
    const alt = satellite.radiansToDegrees(look.elevation);
    const az = (satellite.radiansToDegrees(look.azimuth) + 360) % 360;
    const rangeKm = look.rangeSat;
    if (![alt, az, ra, dec, rangeKm].every(Number.isFinite) || rangeKm <= 0) throw new Error(invalid);
    return { alt, az, ra, dec, rangeKm, sunlit: isSunlit(position, time) };
}

// El mapa y el predictor de la ISS se montan por separado y comparten la solicitud en curso.
const pending = new Map<string, Promise<SatelliteOrbit>>();
export function currentOrbit(key: string) {
    const current = pending.get(key);
    if (current) return current;
    const promise = loadSatelliteOrbit(key).finally(() => pending.delete(key));
    pending.set(key, promise);
    return promise;
}
