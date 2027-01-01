import withSerwist from "@serwist/next";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
    // Imagen Docker minima para Dokploy (genera .next/standalone)
    output: "standalone",
    poweredByHeader: false,
    // Headers de caché para los catálogos binarios grandes y seguridad básica en /api/*
    async headers() {
        return [
            {
                source: "/(hipparcos|ngc|iau-boundaries)\\.bin",
                headers: [
                    {
                        key: "Cache-Control",
                        value: "public, max-age=7776000, immutable", // 90 días
                    },
                ],
            },
            {
                source: "/api/:path*",
                headers: [
                    {
                        key: "X-Content-Type-Options",
                        value: "nosniff",
                    },
                    {
                        key: "Referrer-Policy",
                        value: "strict-origin-when-cross-origin",
                    },
                ],
            },
        ];
    },
};

const withPWA = withSerwist({
    swSrc: "src/app/sw.ts",
    swDest: "public/sw.js",
    // En desarrollo no registramos SW para no interferir con HMR
    disable: process.env.NODE_ENV === "development",
});

export default withPWA(nextConfig);
