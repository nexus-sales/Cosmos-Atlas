'use client';

import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { Html } from '@react-three/drei';
import { cn } from '@/lib/utils';
import { useAppStore } from '@/stores/useAppStore';
import { useTerrain } from '@/hooks/useTerrain';
import { horizonAltitudeAtAzimuth, type HorizonBand, type HorizonPoint } from '@/lib/astronomy/horizonProfile';

const DEFAULT_FLAT_PROFILE: HorizonPoint[] = Array.from({ length: 72 }, (_, index) => ({
    azimuth: index * 5,
    altitude: 0,
}));

function terrainGeometry(profile: HorizonPoint[], radius: number) {
    const result = new THREE.BufferGeometry();
    const effectiveProfile = profile.length >= 3 ? profile : DEFAULT_FLAT_PROFILE;
    const positions: number[] = [];
    const indices: number[] = [];
    const closed = [...effectiveProfile, { ...effectiveProfile[0], azimuth: 360 }];
    closed.forEach((point) => {
        const az = THREE.MathUtils.degToRad(point.azimuth);
        const topAlt = THREE.MathUtils.degToRad(point.altitude);
        for (const altitude of [-89 * Math.PI / 180, topAlt]) {
            positions.push(
                radius * Math.cos(altitude) * Math.sin(az),
                radius * Math.sin(altitude),
                -radius * Math.cos(altitude) * Math.cos(az),
            );
        }
    });
    for (let index = 0; index < closed.length - 1; index++) {
        const base = index * 2;
        indices.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
    }
    // Cierre inferior en el nadir (altitud -90°)
    const nadirIndex = positions.length / 3;
    positions.push(0, -radius, 0);
    for (let index = 0; index < closed.length - 1; index++) {
        const base = index * 2;
        indices.push(nadirIndex, base, base + 2);
    }

    result.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    result.setIndex(indices);
    result.computeVertexNormals();
    return result;
}

function TerrainBandMesh({ band, index, nightMode }: { band: HorizonBand; index: number; nightMode: boolean }) {
    // Radio menor que la bóveda celeste (91-99) para que el relieve ocluya físicamente objetos
    const radius = 78.0 + index * 0.6;
    const geometry = useMemo(() => terrainGeometry(band.profile, radius), [band.profile, radius]);
    useEffect(() => () => geometry.dispose(), [geometry]);
    // Perspectiva aérea sutil: bandas cercanas más oscuras, lejanas más brumosas
    const dayColors = ['#050b12', '#08131d', '#0d1e29', '#142b38'];
    const nightColors = ['#040000', '#070101', '#0b0202', '#120303'];
    return (
        <mesh geometry={geometry} renderOrder={200 + index}>
            <meshBasicMaterial
                color={(nightMode ? nightColors : dayColors)[index] ?? '#08111a'}
                side={THREE.DoubleSide}
                depthWrite
                depthTest
            />
        </mesh>
    );
}

function TerrainHorizon() {
    const nightMode = useAppStore((state) => state.settings.nightMode);
    const { profile, bands, status } = useTerrain();

    const activeProfile = profile.length >= 3 ? profile : DEFAULT_FLAT_PROFILE;
    const fallbackGeometry = useMemo(() => terrainGeometry(activeProfile, 78.0), [activeProfile]);

    useEffect(() => () => fallbackGeometry.dispose(), [fallbackGeometry]);

    return (
        <>
            {bands.length > 0 && profile.length >= 3
                ? bands.map((band, index) => (
                    <TerrainBandMesh key={band.maxDistanceKm} band={band} index={index} nightMode={nightMode} />
                ))
                : (
                    <mesh geometry={fallbackGeometry} renderOrder={200}>
                        <meshBasicMaterial
                            color={nightMode ? '#060000' : '#060e18'}
                            side={THREE.DoubleSide}
                            depthWrite
                            depthTest
                        />
                    </mesh>
                )
            }
            {status === 'ready' && (
                <Html fullscreen style={{ pointerEvents: 'none' }} zIndexRange={[6, 0]}>
                    <div className="pointer-events-none absolute left-3 top-9 rounded border border-white/10 bg-black/45 px-2 py-1 font-mono text-[10px] uppercase tracking-wider text-white/55 backdrop-blur-sm">
                        Relieve estimado · Copernicus DEM 90 m
                    </div>
                </Html>
            )}
        </>
    );
}

const CARDINALS = [
    { label: 'N',  az: 0,   dayColor: '#ff5f5f', isNorth: true },
    { label: 'NE', az: 45,  dayColor: '#6f90b4' },
    { label: 'E',  az: 90,  dayColor: '#8cb2f2' },
    { label: 'SE', az: 135, dayColor: '#6f90b4' },
    { label: 'S',  az: 180, dayColor: '#7c82f2' },
    { label: 'SO', az: 225, dayColor: '#6f90b4' },
    { label: 'O',  az: 270, dayColor: '#8cb2f2' },
    { label: 'NO', az: 315, dayColor: '#6f90b4' },
] as const;

/**
 * Horizonte en espacio MUNDO (sin rotación con el cielo).
 * - Relieve DEM multicapa con perspectiva aérea sutil.
 * - Puntos cardinales posicionados sobre la silueta real y respetando nightMode.
 */
export default function Horizon() {
    const viewMode = useAppStore(s => s.viewMode);
    const nightMode = useAppStore(s => s.settings.nightMode);
    const { profile } = useTerrain();

    if (viewMode === 'camera') return null;

    const accentColor = nightMode ? '#ff3333' : '#1a3a5a';

    return (
        <group>
            <TerrainHorizon />
            {/* ── Suelo Profundo ─── */}
            <mesh
                position={[0, -0.05, 0]}
                rotation={[-Math.PI / 2, 0, 0]}
                renderOrder={199}
            >
                <circleGeometry args={[77, 64]} />
                <meshBasicMaterial
                    color={nightMode ? '#040000' : '#010205'}
                    side={THREE.FrontSide}
                    depthWrite={true}
                    depthTest={true}
                />
            </mesh>

            {/* ── Extinción Atmosférica / Gradiente de Horizonte ─── */}
            <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.02, 0]} renderOrder={1}>
                <ringGeometry args={[99, 105, 128]} />
                <meshBasicMaterial
                    color={nightMode ? '#220000' : '#1e3a5a'}
                    transparent
                    opacity={0.7}
                    side={THREE.DoubleSide}
                    depthWrite={false}
                />
            </mesh>

            {/* ── Calima / Haze Atmosférico (borde del horizonte) ─── */}
            <mesh
                position={[0, -0.2, 0]}
                rotation={[-Math.PI / 2, 0, 0]}
                renderOrder={4}
            >
                <ringGeometry args={[85, 115, 128]} />
                <meshBasicMaterial
                    color={accentColor}
                    transparent
                    opacity={0.26}
                    side={THREE.DoubleSide}
                    blending={THREE.AdditiveBlending}
                    depthWrite={false}
                />
            </mesh>

            {/* ── Capa de dispersión secundaria (Rayleigh) ─── */}
            <mesh
                position={[0, -0.1, 0]}
                rotation={[-Math.PI / 2, 0, 0]}
                renderOrder={5}
            >
                <ringGeometry args={[90, 105, 128]} />
                <meshBasicMaterial
                    color={nightMode ? '#ff1111' : '#4ba3e3'}
                    transparent
                    opacity={0.2}
                    blending={THREE.AdditiveBlending}
                    depthWrite={false}
                />
            </mesh>

            {/* ── Puntos cardinales anclados sobre el relieve real ─── */}
            {CARDINALS.map((c) => {
                const terrainAlt = profile.length >= 3 ? horizonAltitudeAtAzimuth(profile, c.az) : 0;
                const isMain = c.label.length === 1;
                const color = nightMode
                    ? (c.label === 'N' ? '#ff3333' : isMain ? '#cc2a2a' : '#882020')
                    : c.dayColor;
                return (
                    <CardinalPoint
                        key={c.label}
                        label={c.label}
                        az={c.az}
                        altitudeDeg={Math.max(0, terrainAlt) + (isMain ? 1.4 : 0.7)}
                        color={color}
                        isNorth={'isNorth' in c ? c.isNorth : false}
                    />
                );
            })}
        </group>
    );
}

function CardinalPoint({
    label,
    az,
    altitudeDeg,
    color,
    isNorth,
}: {
    label: string;
    az: number;
    altitudeDeg: number;
    color: string;
    isNorth?: boolean;
}) {
    const azRad = THREE.MathUtils.degToRad(az);
    const altRad = THREE.MathUtils.degToRad(altitudeDeg);
    const r = 77;
    const x = r * Math.cos(altRad) * Math.sin(azRad);
    const y = r * Math.sin(altRad);
    const z = -r * Math.cos(altRad) * Math.cos(azRad);
    const isMain = label.length === 1;

    return (
        <Html position={[x, y, z]} center zIndexRange={[10, 0]}>
            <div
                className={cn(
                    "flex flex-col items-center pointer-events-none select-none transition-all duration-500",
                    isMain ? "opacity-90 scale-100" : "opacity-45 scale-[0.85]"
                )}
                style={{ color }}
            >
                <div
                    className={cn(
                        "font-sans tracking-widest",
                        isNorth ? "font-[900]" : "font-[600]"
                    )}
                    style={{
                        fontSize: isMain ? '18px' : '11px',
                        textShadow: `0 0 15px ${color}66, 0 0 30px ${color}33`,
                    }}
                >
                    {label}
                </div>
                {isMain && (
                    <div
                        className="w-1 h-1 rounded-full mt-1"
                        style={{ backgroundColor: color, boxShadow: `0 0 8px ${color}` }}
                    />
                )}
            </div>
        </Html>
    );
}
