import { NextResponse } from 'next/server';
import { checkRateLimit, rateLimitResponse } from '@/lib/server/rateLimit';

const MAX_REPORT_BYTES = 8_000;
const NO_CONTENT_HEADERS = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};

function safeOriginOnly(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || !raw) return undefined;
  if (raw === 'inline' || raw === 'eval' || raw === 'self' || raw === 'data' || raw === 'blob') return raw;
  try {
    return new URL(raw).origin;
  } catch {
    return undefined;
  }
}

function summarizeReport(payload: unknown): Array<{ directive?: string; blocked?: string }> {
  if (!payload || typeof payload !== 'object') return [];

  // Formato clásico application/csp-report: { "csp-report": { ... } }
  if ('csp-report' in payload && payload['csp-report'] && typeof payload['csp-report'] === 'object') {
    const r = payload['csp-report'] as Record<string, unknown>;
    return [{
      directive: typeof r['effective-directive'] === 'string'
        ? r['effective-directive'].slice(0, 64)
        : typeof r['violated-directive'] === 'string'
          ? r['violated-directive'].slice(0, 64)
          : undefined,
      blocked: safeOriginOnly(r['blocked-uri']),
    }];
  }

  // Formato Reporting API v1 (application/reports+json): Array<{ type: 'csp-violation', body: { ... } }>
  if (Array.isArray(payload)) {
    return payload
      .slice(0, 5)
      .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === 'object'))
      .map((entry) => {
        const body = entry.body && typeof entry.body === 'object' ? entry.body as Record<string, unknown> : {};
        return {
          directive: typeof body.effectiveDirective === 'string' ? body.effectiveDirective.slice(0, 64) : undefined,
          blocked: safeOriginOnly(body.blockedURL),
        };
      });
  }

  return [];
}

export async function POST(request: Request) {
  const limit = await checkRateLimit(request, { namespace: 'csp-report', max: 30, windowMs: 60_000 });
  if (!limit.ok) return rateLimitResponse(limit);

  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).length > MAX_REPORT_BYTES) {
      return new NextResponse(null, { status: 413, headers: NO_CONTENT_HEADERS });
    }
    if (!raw.trim()) {
      return new NextResponse(null, { status: 400, headers: NO_CONTENT_HEADERS });
    }
    const parsed: unknown = JSON.parse(raw);
    const items = summarizeReport(parsed).filter((item) => item.directive || item.blocked);
    if (items.length > 0) {
      // Sin IPs, cookies, User-Agent, document-uri completa ni query strings.
      console.warn('[csp-report]', JSON.stringify(items));
    }
    return new NextResponse(null, { status: 204, headers: NO_CONTENT_HEADERS });
  } catch {
    return new NextResponse(null, { status: 400, headers: NO_CONTENT_HEADERS });
  }
}
