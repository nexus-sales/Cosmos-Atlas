import { afterEach, describe, expect, it, vi } from 'vitest';
import { POST } from './route';

function jsonRequest(body: string, ip = '198.51.100.1') {
    return new Request('http://localhost/api/astronomer', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'x-forwarded-for': ip,
        },
        body,
    });
}

describe('POST /api/astronomer', () => {
    const originalApiKey = process.env.OPENAI_API_KEY;
    const originalModel = process.env.OPENAI_MODEL;

    afterEach(() => {
        vi.restoreAllMocks();
        if (originalApiKey === undefined) delete process.env.OPENAI_API_KEY;
        else process.env.OPENAI_API_KEY = originalApiKey;
        if (originalModel === undefined) delete process.env.OPENAI_MODEL;
        else process.env.OPENAI_MODEL = originalModel;
    });

    it('returns HTTP 400 on malformed JSON', async () => {
        const res = await POST(jsonRequest('{bad json', '198.51.100.10'));
        expect(res.status).toBe(400);
        await expect(res.json()).resolves.toMatchObject({ error: 'invalid json' });
    });

    it('returns HTTP 400 on empty body', async () => {
        const res = await POST(jsonRequest('   ', '198.51.100.11'));
        expect(res.status).toBe(400);
        await expect(res.json()).resolves.toMatchObject({ error: 'invalid json' });
    });

    it('sends store: false, solar filter warning rule, and never falls back to retired gpt-4.1-mini', async () => {
        process.env.OPENAI_API_KEY = 'test-key-not-real';
        process.env.OPENAI_MODEL = 'gpt-4.1-mini';

        const calledModels: string[] = [];
        let capturedPayload: Record<string, unknown> | null = null;

        vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
            const url = String(input);
            if (url.includes('api.openai.com/v1/responses')) {
                const payload = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
                capturedPayload = payload;
                calledModels.push(String(payload.model));
                return Response.json({ output_text: 'Nunca mires el Sol sin filtro solar certificado.' });
            }
            return new Response('unexpected fetch', { status: 500 });
        });

        const res = await POST(jsonRequest(JSON.stringify({
            question: '¿Cómo puedo observar el Sol hoy?',
            mode: 'openai',
            context: { objectName: 'Sol', observer: { lat: 28.3456, lon: -16.3456 } },
        }), '198.51.100.12'));

        expect(res.status).toBe(200);
        expect(capturedPayload).not.toBeNull();
        expect(capturedPayload!.store).toBe(false);
        expect(String(capturedPayload!.instructions)).toContain('filtro solar certificado');
        expect(calledModels).not.toContain('gpt-4.1-mini');
        expect(calledModels).toEqual(['gpt-6-luna']);
    });

    it('does not retry on deterministic 401/400 responses and omits Zod internals on 400', async () => {
        process.env.OPENAI_API_KEY = 'test-key-not-real';
        process.env.OPENAI_MODEL = 'gpt-6-luna';

        const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
            Response.json({ error: { message: 'bad key' } }, { status: 401 }),
        );

        const res = await POST(jsonRequest(JSON.stringify({
            question: '¿Cómo se ve Júpiter?',
            mode: 'openai',
        }), '198.51.100.13'));

        expect(res.status).toBe(200);
        const body = await res.json() as { source: string; warning?: string };
        expect(body.source).toBe('local');
        expect(body.warning).toBe('AI fallback');
        expect(fetchSpy).toHaveBeenCalledTimes(1);

        const badRes = await POST(jsonRequest(JSON.stringify({ question: 'x' }), '198.51.100.14'));
        expect(badRes.status).toBe(400);
        const badBody = await badRes.json() as Record<string, unknown>;
        expect(badBody.details).toBeUndefined();
    });
});
