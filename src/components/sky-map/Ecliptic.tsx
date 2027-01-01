'use client';

import { useEffect, useMemo } from 'react';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import { equatorialTo3D } from '@/lib/astronomy/transforms';
import { useAppStore } from '@/stores/useAppStore';

/**
 * Eclíptica — el camino aparente del Sol sobre la esfera celeste.
 * - Oblicuidad verdadera de la fecha (IAU/Meeus).
 * - Marcas de equinoccios y solsticios (♈/♋/♎/♑).
 * - Soporte de modo noche y liberación GPU limpia.
 */

const RADIUS = 91; // ligeramente dentro de la cuadrícula ecuatorial

/** Oblicuidad media de la eclíptica en radianes para la fecha dada (Meeus). */
function meanObliquityRad(date: Date): number {
    const jd = date.getTime() / 86_400_000 + 2440587.5;
    const T = (jd - 2451545.0) / 36525.0;
    const arcsec = 84381.448 - 46.8150 * T - 0.00059 * T * T + 0.001813 * T * T * T;
    return ((arcsec / 3600) * Math.PI) / 180;
}

/** Convierte longitud eclíptica λ (grados) a coordenadas ecuatoriales */
function eclipticToEquatorial(lambdaDeg: number, obliqRad: number): { ra: number; dec: number } {
    const l = (lambdaDeg * Math.PI) / 180;
    const raDeg = ((Math.atan2(Math.sin(l) * Math.cos(obliqRad), Math.cos(l)) * 180) / Math.PI + 360) % 360;
    const decDeg = (Math.asin(Math.sin(obliqRad) * Math.sin(l)) * 180) / Math.PI;
    return { ra: raDeg, dec: decDeg };
}

const CARDINAL_NODES = [
    { lambda: 0,   symbol: '♈', title: 'Equinoccio vernal' },
    { lambda: 90,  symbol: '♋', title: 'Solsticio de junio' },
    { lambda: 180, symbol: '♎', title: 'Equinoccio de otoño' },
    { lambda: 270, symbol: '♑', title: 'Solsticio de diciembre' },
] as const;

export default function Ecliptic() {
    const nightMode = useAppStore((s) => s.settings.nightMode);
    const timeMinute = useAppStore((s) => s.timeMinute);
    // Actualizar solo al cambiar de año (la oblicuidad cambia ~0.47"/año)
    const epochYear = timeMinute.getUTCFullYear();

    const { lineGeom, ticksGeom, markers } = useMemo(() => {
        const obliqRad = meanObliquityRad(new Date(Date.UTC(epochYear, 0, 1)));

        // Línea principal cerrada de la eclíptica (lineSegments → 1 draw call)
        const mainPts: number[] = [];
        for (let lambda = 0; lambda < 360; lambda += 1) {
            const a = eclipticToEquatorial(lambda, obliqRad);
            const b = eclipticToEquatorial(lambda + 1, obliqRad);
            mainPts.push(
                ...equatorialTo3D(a.ra, a.dec, RADIUS),
                ...equatorialTo3D(b.ra, b.dec, RADIUS),
            );
        }
        const lineGeom = new THREE.BufferGeometry();
        lineGeom.setAttribute('position', new THREE.Float32BufferAttribute(mainPts, 3));

        // Ticks cada 30° (signos/meses eclípticos) perpendiculares al plano
        const tickPts: number[] = [];
        for (let lambda = 0; lambda < 360; lambda += 30) {
            const c = eclipticToEquatorial(lambda, obliqRad);
            const center = new THREE.Vector3(...equatorialTo3D(c.ra, c.dec, RADIUS));
            const next = eclipticToEquatorial(lambda + 1, obliqRad);
            const tangent = new THREE.Vector3(...equatorialTo3D(next.ra, next.dec, RADIUS)).sub(center).normalize();
            const normal = center.clone().normalize();
            const perp = new THREE.Vector3().crossVectors(normal, tangent).normalize();
            const halfLen = lambda % 90 === 0 ? 1.1 : 0.6;
            const p0 = center.clone().addScaledVector(perp, -halfLen);
            const p1 = center.clone().addScaledVector(perp, halfLen);
            tickPts.push(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z);
        }
        const ticksGeom = new THREE.BufferGeometry();
        ticksGeom.setAttribute('position', new THREE.Float32BufferAttribute(tickPts, 3));

        const markers = CARDINAL_NODES.map((node) => {
            const { ra, dec } = eclipticToEquatorial(node.lambda, obliqRad);
            return { ...node, pos: equatorialTo3D(ra, dec, RADIUS) as [number, number, number] };
        });

        return { lineGeom, ticksGeom, markers };
    }, [epochYear]);

    useEffect(() => {
        return () => {
            lineGeom.dispose();
            ticksGeom.dispose();
        };
    }, [lineGeom, ticksGeom]);

    const mainColor = nightMode ? '#cc2a2a' : '#f59e0b';
    const tickColor = nightMode ? '#ff4444' : '#fbbf24';

    return (
        <group>
            <lineSegments geometry={lineGeom}>
                <lineBasicMaterial color={mainColor} transparent opacity={nightMode ? 0.35 : 0.45} depthWrite={false} depthTest={true} />
            </lineSegments>
            <lineSegments geometry={ticksGeom}>
                <lineBasicMaterial color={tickColor} transparent opacity={nightMode ? 0.45 : 0.6} depthWrite={false} depthTest={true} />
            </lineSegments>
            {markers.map((m) => (
                <Html key={m.symbol} position={m.pos} center zIndexRange={[5, 0]}>
                    <span
                        title={m.title}
                        className="pointer-events-none select-none font-mono text-[10px] opacity-60"
                        style={{ color: tickColor, textShadow: '0 0 6px rgba(0,0,0,0.9)' }}
                    >
                        {m.symbol}
                    </span>
                </Html>
            ))}
        </group>
    );
}
