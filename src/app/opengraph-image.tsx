import { ImageResponse } from 'next/og';

export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';
export const alt = 'Cosmos Atlas — Planetario 3D interactivo y guía del cielo';

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          alignItems: 'flex-start',
          padding: '80px',
          background: 'radial-gradient(circle at 80% 20%, #0f2547 0%, #040d1e 50%, #020611 100%)',
          color: '#f0f4f8',
          fontFamily: 'system-ui, sans-serif',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '16px',
            marginBottom: '28px',
            fontSize: '20px',
            letterSpacing: '0.28em',
            textTransform: 'uppercase',
            color: '#7dd3fc',
          }}
        >
          <svg width="24" height="24" viewBox="0 0 24 24" fill="#7dd3fc">
            <path d="M12 2L14.6 9.4L22 12L14.6 14.6L12 22L9.4 14.6L2 12L9.4 9.4L12 2Z" />
          </svg>
          <span>Cosmos Atlas</span>
        </div>
        <div
          style={{
            fontSize: '68px',
            fontWeight: 700,
            lineHeight: 1.08,
            maxWidth: '900px',
            marginBottom: '28px',
          }}
        >
          El cielo de esta noche, en 3D desde donde estás.
        </div>
        <div
          style={{
            fontSize: '26px',
            color: '#94a3b8',
            maxWidth: '880px',
            lineHeight: 1.4,
          }}
        >
          14.211 estrellas Hipparcos · 3.987 objetos NGC/IC · 88 constelaciones IAU · Efemérides y modo AR
        </div>
      </div>
    ),
    { ...size },
  );
}
