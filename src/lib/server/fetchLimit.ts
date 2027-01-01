/**
 * Helpers para leer respuestas upstream con límite estricto de bytes,
 * evitando cargar payloads anómalos completos en memoria.
 */
export async function readTextWithLimit(response: Response, maxBytes: number): Promise<string> {
    const headerLength = Number(response.headers.get('content-length') ?? 0);
    if (Number.isFinite(headerLength) && headerLength > maxBytes) {
        await response.body?.cancel().catch(() => undefined);
        throw new Error(`Upstream response exceeds ${maxBytes} bytes`);
    }

    const reader = response.body?.getReader();
    if (!reader) {
        const text = await response.text();
        if (new TextEncoder().encode(text).byteLength > maxBytes) {
            throw new Error(`Upstream response exceeds ${maxBytes} bytes`);
        }
        return text;
    }

    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (!value) continue;
            total += value.byteLength;
            if (total > maxBytes) {
                await reader.cancel().catch(() => undefined);
                throw new Error(`Upstream response exceeds ${maxBytes} bytes`);
            }
            chunks.push(value);
        }
    } finally {
        reader.releaseLock();
    }

    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return new TextDecoder().decode(merged);
}

export async function readJsonWithLimit<T = unknown>(response: Response, maxBytes: number): Promise<T> {
    const text = await readTextWithLimit(response, maxBytes);
    return JSON.parse(text) as T;
}

export function sanitizeErrorMessage(error: unknown): string {
    if (error instanceof Error) {
        return `${error.name}: ${error.message}`.slice(0, 200);
    }
    return 'unknown error';
}
