'use client';

import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { Html } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import { cn } from '@/lib/utils';
import { useAppStore } from '@/stores/useAppStore';
import { useTerrain } from '@/hooks/useTerrain';
import { moonHorRef, sunHorRef } from '@/lib/skyRefs';
import { lunarSkyGlow } from '@/lib/astronomy/skyBrightness';
import { horizonAltitudeAtAzimuth, type HorizonBand, type HorizonPoint } from '@/lib/astronomy/horizonProfile';

/**
 * Silueta suave procedural de respaldo (solo mientras no hay DEM real cargado),
 * evitando una línea recta negra rígida al partir la pantalla.
 * No altera la oclusión real cuando Copernicus DEM ya está disponible.
 */
function makeProceduralRidgeProfile(phaseOffset: number, baseAlt: number, amplitude: number): HorizonPoint[] {
    return Array.from({ length: 120 }, (_, i) => {
        const az = i * 3;
        const r = (az * Math.PI) / 180;
        const h = baseAlt
            + Math.sin(r * 2 + phaseOffset) * amplitude * 0.45
            + Math.sin(r * 5 + phaseOffset * 1.7) * amplitude * 0.30
            + Math.sin(r * 9 - phaseOffset * 0.9) * amplitude * 0.16
            + Math.sin(r * 17 + phaseOffset * 2.3) * amplitude * 0.09;
        return { azimuth: az, altitude: Math.max(0.15, h) };
    });
}

const FALLBACK_BANDS: HorizonBand[] = [
    { maxDistanceKm: 4,  profile: makeProceduralRidgeProfile(0.2, 0.8, 0.55) },
    { maxDistanceKm: 12, profile: makeProceduralRidgeProfile(1.8, 1.5, 0.95) },
    { maxDistanceKm: 28, profile: makeProceduralRidgeProfile(3.4, 2.3, 1.45) },
];

// ── Shader de relieve con iluminación solar/lunar, neblina y Bortle ──────────
const TERRAIN_VERTEX_SHADER = `
    attribute float aCrest;
    varying vec3 vDir;
    varying float vCrest;
    varying float vAltRad;

    void main() {
        vDir = normalize(position);
        vCrest = aCrest;
        vAltRad = asin(clamp(vDir.y, -1.0, 1.0));
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
`;

const TERRAIN_FRAGMENT_SHADER = `
    uniform vec3 uSunDir;
    uniform vec3 uMoonDir;
    uniform float uMoonGlow;
    uniform float uBortle;
    uniform float uLayerDepth; // 0 = cercana (más oscura), 1 = lejana (más bruma)
    uniform float uOpacity;
    uniform bool uNightMode;

    varying vec3 vDir;
    varying float vCrest;
    varying float vAltRad;

    // Ruido hash discreto para dar textura sutil al suelo/roca sin flat black
    float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
    }

    float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
            mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
            mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
            f.y
        );
    }

    void main() {
        vec3 viewDir = normalize(vDir);
        vec3 horizDir = normalize(vec3(viewDir.x, 0.0, viewDir.z));
        vec3 sunHoriz = normalize(vec3(uSunDir.x, 0.0, uSunDir.z) + vec3(0.0, 0.0, 1e-5));
        vec3 moonHoriz = normalize(vec3(uMoonDir.x, 0.0, uMoonDir.z) + vec3(0.0, 0.0, 1e-5));

        float sunAlt = uSunDir.y;
        float dayFactor = smoothstep(-0.18, 0.22, sunAlt);
        float twilightPeak = smoothstep(-0.28, -0.05, sunAlt) * (1.0 - smoothstep(-0.01, 0.16, sunAlt));
        float sunAlign = max(0.0, dot(horizDir, sunHoriz));
        float moonAlign = max(0.0, dot(horizDir, moonHoriz));

        // Micro-relieve fino y discreto (roca/terreno natural sin aspecto nuboso)
        float azAngle = atan(viewDir.x, -viewDir.z);
        float grain = vnoise(vec2(azAngle * 82.0, vAltRad * 120.0)) * 0.60
                    + vnoise(vec2(azAngle * 210.0, vAltRad * 260.0)) * 0.40;
        float texMod = 0.93 + grain * 0.14;

        // Colores base del suelo (gradiente nadir → cresta)
        float ridgeRim = pow(clamp(vCrest, 0.0, 1.0), 4.0);
        float depthLift = pow(clamp(vCrest, 0.0, 1.0), 1.5);

        // Noche: suelo oscuro carbón-azulado con ligera separación en las crestas
        vec3 nightBase = mix(vec3(0.003, 0.005, 0.010), vec3(0.014, 0.022, 0.038), depthLift);
        nightBase += vec3(0.014, 0.022, 0.036) * uLayerDepth * depthLift;

        // Día: terreno oscuro natural (pizarra/oliva) con perspectiva aérea solo en crestas lejanas
        vec3 dayNear = mix(vec3(0.016, 0.022, 0.026), vec3(0.038, 0.056, 0.074), depthLift);
        vec3 dayHaze = mix(vec3(0.055, 0.088, 0.135), vec3(0.14, 0.22, 0.34), depthLift);
        vec3 dayBase = mix(dayNear, dayHaze, 0.20 + 0.52 * uLayerDepth);

        vec3 baseColor = mix(nightBase, dayBase, dayFactor) * texMod;

        // Contraluz solar cálido en las crestas durante crepúsculo/amanecer
        vec3 sunsetRim = vec3(0.58, 0.23, 0.11)
                       * (0.25 + 0.75 * pow(sunAlign, 2.2))
                       * twilightPeak
                       * (0.25 + 0.75 * uLayerDepth)
                       * ridgeRim;

        // Bruma de horizonte diurna sutil pegada a la silueta real (sin lavar a blanco)
        vec3 dayRim = vec3(0.16, 0.27, 0.44)
                    * dayFactor
                    * (0.25 + 0.75 * uLayerDepth)
                    * ridgeRim
                    * 0.45;

        // Resplandor de contaminación lumínica (Bortle) en el borde nocturno
        float pollutionT = clamp((uBortle - 2.0) / 7.0, 0.0, 1.0);
        vec3 bortleRim = mix(vec3(0.03, 0.02, 0.01), vec3(0.22, 0.12, 0.05), pollutionT)
                       * pollutionT
                       * (1.0 - dayFactor * 0.85)
                       * (0.35 + 0.65 * uLayerDepth)
                       * pow(clamp(vCrest, 0.0, 1.0), 4.5);

        // Luz lunar rasante en las crestas cuando la Luna ilumina
        vec3 moonRim = vec3(0.12, 0.16, 0.24)
                     * uMoonGlow
                     * (0.35 + 0.65 * pow(moonAlign, 2.5))
                     * (1.0 - dayFactor)
                     * ridgeRim
                     * (0.4 + 0.6 * uLayerDepth);

        vec3 finalColor = baseColor + sunsetRim + dayRim + bortleRim + moonRim;

        if (uNightMode) {
            float lum = dot(finalColor, vec3(0.299, 0.587, 0.114));
            finalColor = vec3(lum * 0.95, 0.0, 0.0);
        }

        gl_FragColor = vec4(finalColor, uOpacity);
    }
`;

// ── Geometría de banda de terreno con atributo aCrest (0=nadir, 1=cresta) ────
function terrainGeometry(profile: HorizonPoint[], radius: number) {
    const result = new THREE.BufferGeometry();
    const effectiveProfile = profile.length >= 3 ? profile : FALLBACK_BANDS[0].profile;
    const positions: number[] = [];
    const crests: number[] = [];
    const indices: number[] = [];
    const closed = [...effectiveProfile, { ...effectiveProfile[0], azimuth: 360 }];

    // Anillo intermedio para gradiente suave cerca de la cresta (sin estiramientos lineales)
    const rows = [-89, -18, -5, -1.2];
    closed.forEach((point) => {
        const az = THREE.MathUtils.degToRad(point.azimuth);
        const topAlt = point.altitude;
        const sampleAlts = [...rows, topAlt];
        sampleAlts.forEach((altDeg, rowIdx) => {
            const alt = THREE.MathUtils.degToRad(Math.min(altDeg, topAlt));
            positions.push(
                radius * Math.cos(alt) * Math.sin(az),
                radius * Math.sin(alt),
                -radius * Math.cos(alt) * Math.cos(az),
            );
            // Mapear la cresta a 1.0 y el nadir a 0.0 con curva concentrada cerca del horizonte
            const c = rowIdx === sampleAlts.length - 1 ? 1.0
                : rowIdx === 3 ? 0.86
                : rowIdx === 2 ? 0.64
                : rowIdx === 1 ? 0.30
                : 0.0;
            crests.push(c);
        });
    });

    const rowCount = rows.length + 1;
    for (let i = 0; i < closed.length - 1; i++) {
        for (let r = 0; r < rowCount - 1; r++) {
            const a = i * rowCount + r;
            const b = (i + 1) * rowCount + r;
            const c = a + 1;
            const d = b + 1;
            indices.push(a, b, c, c, b, d);
        }
    }

    // Cierre inferior en el nadir
    const nadirIndex = positions.length / 3;
    positions.push(0, -radius, 0);
    crests.push(0);
    for (let i = 0; i < closed.length - 1; i++) {
        const base = i * rowCount;
        indices.push(nadirIndex, base, base + rowCount);
    }

    result.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    result.setAttribute('aCrest', new THREE.Float32BufferAttribute(crests, 1));
    result.setIndex(indices);
    result.computeVertexNormals();
    return result;
}

// ── Regla de acimut sutil en el borde del horizonte ──────────────────────────
function AzimuthTicks({ nightMode }: { nightMode: boolean }) {
    const geometry = useMemo(() => {
        const r = 77.2;
        const pts: number[] = [];
        for (let az = 0; az < 360; az += 15) {
            const rad = THREE.MathUtils.degToRad(az);
            const isMajor = az % 45 === 0;
            const isMid = az % 30 === 0;
            const bottomAlt = THREE.MathUtils.degToRad(-0.15);
            const topAlt = THREE.MathUtils.degToRad(isMajor ? 0.95 : isMid ? 0.55 : 0.30);
            pts.push(
                r * Math.cos(bottomAlt) * Math.sin(rad),
                r * Math.sin(bottomAlt),
                -r * Math.cos(bottomAlt) * Math.cos(rad),
                r * Math.cos(topAlt) * Math.sin(rad),
                r * Math.sin(topAlt),
                -r * Math.cos(topAlt) * Math.cos(rad),
            );
        }
        // Línea base fina de 0°
        for (let az = 0; az < 360; az += 3) {
            const a0 = THREE.MathUtils.degToRad(az);
            const a1 = THREE.MathUtils.degToRad(az + 3);
            pts.push(
                r * Math.sin(a0), 0, -r * Math.cos(a0),
                r * Math.sin(a1), 0, -r * Math.cos(a1),
            );
        }
        const geom = new THREE.BufferGeometry();
        geom.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
        return geom;
    }, []);

    useEffect(() => () => geometry.dispose(), [geometry]);

    return (
        <lineSegments geometry={geometry} renderOrder={210}>
            <lineBasicMaterial
                color={nightMode ? '#991b1b' : '#7ea2c9'}
                transparent
                opacity={nightMode ? 0.25 : 0.22}
                depthWrite={false}
                depthTest={false}
            />
        </lineSegments>
    );
}

// ── Banda de terreno con shader dinámico ─────────────────────────────────────
function TerrainBandMesh({
    band,
    index,
    totalBands,
    opacity,
}: {
    band: HorizonBand;
    index: number;
    totalBands: number;
    opacity: number;
}) {
    const matRef = useRef<THREE.ShaderMaterial>(null);
    // Las bandas cercanas (index 0) tapan a las lejanas (index N-1)
    const radius = 78.0 + index * 0.55;
    const layerDepth = totalBands > 1 ? index / (totalBands - 1) : 0;

    const geometry = useMemo(() => terrainGeometry(band.profile, radius), [band.profile, radius]);
    useEffect(() => () => geometry.dispose(), [geometry]);

    const uniforms = useMemo(() => ({
        uSunDir: { value: new THREE.Vector3(1, -0.5, 0) },
        uMoonDir: { value: new THREE.Vector3(-1, -0.5, 0) },
        uMoonGlow: { value: 0 },
        uBortle: { value: 4 },
        uLayerDepth: { value: layerDepth },
        uOpacity: { value: opacity },
        uNightMode: { value: false },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }), []);

    useFrame(() => {
        const mat = matRef.current;
        if (!mat) return;
        const { settings } = useAppStore.getState();

        const sEl = THREE.MathUtils.degToRad(sunHorRef.alt);
        const sAz = THREE.MathUtils.degToRad(sunHorRef.az);
        mat.uniforms.uSunDir.value.set(
            Math.cos(sEl) * Math.sin(sAz),
            Math.sin(sEl),
            -Math.cos(sEl) * Math.cos(sAz),
        );

        const mEl = THREE.MathUtils.degToRad(moonHorRef.alt);
        const mAz = THREE.MathUtils.degToRad(moonHorRef.az);
        mat.uniforms.uMoonDir.value.set(
            Math.cos(mEl) * Math.sin(mAz),
            Math.sin(mEl),
            -Math.cos(mEl) * Math.cos(mAz),
        );

        mat.uniforms.uMoonGlow.value = lunarSkyGlow(moonHorRef.alt, moonHorRef.illuminatedFraction);
        mat.uniforms.uBortle.value = settings.bortleScale;
        mat.uniforms.uLayerDepth.value = layerDepth;
        mat.uniforms.uOpacity.value = opacity;
        mat.uniforms.uNightMode.value = settings.nightMode;
    });

    return (
        <mesh geometry={geometry} renderOrder={200 + index}>
            <shaderMaterial
                ref={matRef}
                vertexShader={TERRAIN_VERTEX_SHADER}
                fragmentShader={TERRAIN_FRAGMENT_SHADER}
                uniforms={uniforms}
                side={THREE.DoubleSide}
                transparent={opacity < 0.999}
                depthWrite={opacity >= 0.999}
                depthTest
            />
        </mesh>
    );
}

function TerrainHorizon({ opacity }: { opacity: number }) {
    const { profile, bands, status } = useTerrain();
    const hasRealDem = bands.length > 0 && profile.length >= 3;
    const renderBands = hasRealDem ? bands : FALLBACK_BANDS;

    return (
        <>
            {renderBands.map((band, index) => (
                <TerrainBandMesh
                    key={`${hasRealDem ? 'dem' : 'proc'}-${band.maxDistanceKm}`}
                    band={band}
                    index={index}
                    totalBands={renderBands.length}
                    opacity={opacity}
                />
            ))}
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
    { label: 'N',  az: 0,   dayColor: '#ff6666', isNorth: true },
    { label: 'NE', az: 45,  dayColor: '#8ba8c8' },
    { label: 'E',  az: 90,  dayColor: '#9fc0f7' },
    { label: 'SE', az: 135, dayColor: '#8ba8c8' },
    { label: 'S',  az: 180, dayColor: '#9298f7' },
    { label: 'SO', az: 225, dayColor: '#8ba8c8' },
    { label: 'O',  az: 270, dayColor: '#9fc0f7' },
    { label: 'NO', az: 315, dayColor: '#8ba8c8' },
] as const;

/**
 * Horizonte en espacio MUNDO (sin rotación con el cielo).
 * - Relieve DEM (o silueta procedural suave de respaldo) con shader atmosférico
 *   reactivo al Sol, la Luna, Bortle y nightMode.
 * - Modo de suelo configurable: sólido, traslúcido u oculto.
 * - Regla fina de acimut y cardinales elevados sobre la cresta real.
 */
export default function Horizon() {
    const viewMode = useAppStore(s => s.viewMode);
    const nightMode = useAppStore(s => s.settings.nightMode);
    const horizonMode = useAppStore(s => s.horizonMode ?? 'solid');
    const { profile } = useTerrain();

    if (viewMode === 'camera') return null;

    const terrainOpacity = horizonMode === 'hidden' ? 0 : horizonMode === 'translucent' ? 0.36 : 1.0;

    return (
        <group>
            {terrainOpacity > 0 && <TerrainHorizon opacity={terrainOpacity} />}
            <AzimuthTicks nightMode={nightMode} />

            {/* ── Puntos cardinales anclados sobre la cresta real ─── */}
            {CARDINALS.map((c) => {
                const terrainAlt = profile.length >= 3
                    ? horizonAltitudeAtAzimuth(profile, c.az)
                    : horizonAltitudeAtAzimuth(FALLBACK_BANDS[FALLBACK_BANDS.length - 1].profile, c.az);
                const isMain = c.label.length === 1;
                const color = nightMode
                    ? (c.label === 'N' ? '#ff3a3a' : isMain ? '#cc2a2a' : '#882020')
                    : c.dayColor;
                return (
                    <CardinalPoint
                        key={c.label}
                        label={c.label}
                        az={c.az}
                        altitudeDeg={Math.max(0, terrainAlt) + (isMain ? 2.5 : 1.4)}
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
                    isMain ? "opacity-95 scale-100" : "opacity-55 scale-[0.88]"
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
                        textShadow: `0 0 12px ${color}88, 0 2px 8px rgba(0,0,0,0.95)`,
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
