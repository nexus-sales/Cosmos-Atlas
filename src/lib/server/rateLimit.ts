import { createHash } from 'node:crypto';

export interface RateLimitOptions {
    namespace: string;
    max: number;
    windowMs: number;
}

interface RateLimitResult {
    ok: boolean;
    remaining: number;
    resetAt: number;
}

const MAX_BUCKETS = 10_000;
const UPSTASH_TIMEOUT_MS = 2_000;
const buckets = new Map<string, { count: number; resetAt: number }>();

function hashKey(rawKey: string): string {
    const salt = process.env.RATE_LIMIT_SALT ?? '';
    return createHash('sha256').update(`${salt}:${rawKey}`).digest('hex').slice(0, 24);
}

function pruneBuckets(now: number) {
    for (const [k, v] of buckets) {
        if (v.resetAt <= now) buckets.delete(k);
    }
    while (buckets.size >= MAX_BUCKETS) {
        const oldest = buckets.keys().next().value;
        if (!oldest) break;
        buckets.delete(oldest);
    }
}

export function getClientKey(request: Request) {
    // Vercel y Cloudflare fijan estas cabeceras en su borde.
    const vercelIp = request.headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim();
    if (process.env.VERCEL && vercelIp) return vercelIp.slice(0, 64);

    const cloudflareIp = request.headers.get('cf-connecting-ip')?.trim();
    if (process.env.CF_PAGES && cloudflareIp) return cloudflareIp.slice(0, 64);

    // En proxies convencionales (p. ej. Traefik), el salto más cercano queda al final.
    // Solo confiamos en x-real-ip si el despliegue declara explícitamente TRUST_X_REAL_IP=1
    // tras garantizar que el proxy inverso elimina/sobrescribe la cabecera entrante.
    const forwarded = request.headers.get('x-forwarded-for')
        ?.split(',')
        .map((value) => value.trim())
        .filter(Boolean)
        .at(-1);
    const trustRealIp = process.env.TRUST_X_REAL_IP === '1';
    const raw = (trustRealIp ? request.headers.get('x-real-ip')?.trim() : undefined) || forwarded || 'local';
    return raw.slice(0, 64);
}

/**
 * Permite peticiones same-origin. Cuando la cabecera Origin falta (p. ej. PWA/webview
 * en móvil, llamadas server-side o curl local en pruebas), se permite para no romper
 * clientes legítimos; el límite por IP y el presupuesto diario acotan el uso.
 */
export function isAllowedOrigin(request: Request) {
    const origin = request.headers.get('origin');
    if (!origin) return true;
    try {
        return new URL(origin).origin === new URL(request.url).origin;
    } catch {
        return false;
    }
}

function checkMemoryLimit(key: string, options: RateLimitOptions): RateLimitResult {
    const now = Date.now();
    const bucketKey = `${options.namespace}:${key}`;
    const current = buckets.get(bucketKey);
    if (!current || current.resetAt <= now) {
        if (buckets.size >= MAX_BUCKETS) pruneBuckets(now);
        const resetAt = now + options.windowMs;
        buckets.delete(bucketKey);
        buckets.set(bucketKey, { count: 1, resetAt });
        return { ok: true, remaining: Math.max(0, options.max - 1), resetAt };
    }
    if (current.count >= options.max) return { ok: false, remaining: 0, resetAt: current.resetAt };
    current.count += 1;
    // Refrescar orden para evicción LRU en caso de presión de memoria.
    buckets.delete(bucketKey);
    buckets.set(bucketKey, current);
    return { ok: true, remaining: Math.max(0, options.max - current.count), resetAt: current.resetAt };
}

async function checkUpstashLimit(key: string, options: RateLimitOptions): Promise<RateLimitResult | null> {
    const url = process.env.UPSTASH_REDIS_REST_URL;
    const token = process.env.UPSTASH_REDIS_REST_TOKEN;
    if (!url || !token) return null;

    const bucket = Math.floor(Date.now() / options.windowMs);
    const redisKey = `cosmos:${options.namespace}:rl:${bucket}:${hashKey(key)}`;
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    try {
        // Pipeline atómico: evita claves sin TTL si una segunda petición fallara.
        const response = await fetch(`${url.replace(/\/$/, '')}/pipeline`, {
            method: 'POST',
            headers,
            signal: AbortSignal.timeout(UPSTASH_TIMEOUT_MS),
            cache: 'no-store',
            body: JSON.stringify([
                ['INCR', redisKey],
                ['PEXPIRE', redisKey, options.windowMs, 'NX'],
            ]),
        });
        if (!response.ok) {
            console.warn(`[rateLimit] Upstash HTTP ${response.status}; usando fallback en memoria.`);
            return null;
        }
        const payload = await response.json() as Array<{ result?: number }>;
        const count = Number(payload?.[0]?.result ?? 0);
        if (!Number.isFinite(count) || count <= 0) return null;
        return {
            ok: count <= options.max,
            remaining: Math.max(0, options.max - count),
            resetAt: (bucket + 1) * options.windowMs,
        };
    } catch (error) {
        const reason = error instanceof Error ? error.name : 'error';
        console.warn(`[rateLimit] Upstash falló (${reason}); usando fallback en memoria.`);
        return null;
    }
}

export async function checkRateLimit(request: Request, options: RateLimitOptions) {
    const key = getClientKey(request);
    return await checkUpstashLimit(key, options) ?? checkMemoryLimit(key, options);
}

/**
 * Tope global diario compartido (Upstash si está configurado, o memoria por instancia).
 * Útil como disyuntor de coste adicional al hard cap configurado en el proveedor de IA.
 */
export async function checkGlobalDailyBudget(namespace: string, max: number): Promise<RateLimitResult> {
    const safeMax = Number.isFinite(max) && max > 0 ? Math.floor(max) : 1000;
    const options: RateLimitOptions = { namespace: `${namespace}:daily`, max: safeMax, windowMs: 24 * 60 * 60_000 };
    return await checkUpstashLimit('global', options) ?? checkMemoryLimit('global', options);
}

export function rateLimitResponse(result: RateLimitResult) {
    const retryAfter = Math.max(1, Math.ceil((result.resetAt - Date.now()) / 1000));
    return Response.json(
        { error: 'rate limit exceeded', retryAfter },
        { status: 429, headers: { 'Cache-Control': 'no-store', 'Retry-After': String(retryAfter) } },
    );
}
