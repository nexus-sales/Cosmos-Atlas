'use client';

import { useMemo, useRef, useState, useEffect } from 'react';
import type { CSSProperties } from 'react';
import * as THREE from 'three';
import * as Astronomy from 'astronomy-engine';
import { Html } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import * as satellite from 'satellite.js';
import { useAppStore } from '@/stores/useAppStore';
import { terrainHorizonRef } from '@/lib/skyRefs';
import { horizonAltitudeAtAzimuth } from '@/lib/astronomy/horizonProfile';

import { currentOrbit, orbitValidAt, SATELLITE_OPTIONS, type SatelliteOrbit } from '@/lib/astronomy/satelliteTracks';
import { openSatelliteTrack } from '@/components/panels/SkyTrack';

type RenderKind = 'special' | 'starlink';
type SatellitePoint = {
    name: string;
    satrec: satellite.SatRec;
    color: string;
    size: number;
    kind: RenderKind;
    orbit?: SatelliteOrbit;
};

const markers: Record<string, [string, number]> = {
    iss: ['#ffffff', 50], hubble: ['#aaddff', 32], tiangong: ['#ff8833', 40], noaa18: ['#aaffaa', 28],
};

const RADIUS = 95;
const MAX_SATS = 6000;

// ── TLE localStorage cache ──────────────────────────────────────────────────
const TLE_CACHE_TTL = 48 * 60 * 60 * 1000; // 48 horas

function loadTLECache(key: string): string | null {
    if (typeof window === 'undefined') return null;
    try {
        const raw = localStorage.getItem(key);
        if (!raw) return null;
        const { text, ts } = JSON.parse(raw) as { text: string; ts: number };
        if (Date.now() - ts > TLE_CACHE_TTL) return null;
        return text;
    } catch { return null; }
}

function saveTLECache(key: string, text: string): void {
    if (typeof window === 'undefined') return;
    try {
        localStorage.setItem(key, JSON.stringify({ text, ts: Date.now() }));
    } catch { /* quota exceeded — no pasa nada */ }
}
const STARLINK_CAP_BY_QUALITY = {
    high: 1200,
    medium: 500,
    low: 180,
} as const;
const UPDATE_SKIP_BY_QUALITY = {
    high: 0,
    medium: 1,
    low: 2,
} as const;

export default function Satellites() {
    const pointsRef = useRef<THREE.Points>(null);
    const renderedSatsRef = useRef<SatellitePoint[]>([]);
    const prevVisibleRef = useRef({ special: -1, starlink: -1 });
    const frameCounterRef = useRef(0);
    // showSatellites/showStarlink drive JSX conditionals → subscribe normally
    const showSatellites = useAppStore((state) => state.settings.showSatellites);
    const showStarlink = useAppStore((state) => state.settings.showStarlink);
    const deviceQuality = useAppStore((state) => state.deviceQuality);
    const setSatelliteInfo = useAppStore((state) => state.setSatelliteInfo);
    const [hoveredSat, setHoveredSat] = useState<{
        name: string;
        color: string;
        position: [number, number, number];
    } | null>(null);

    const [specialSats, setSpecialSats] = useState<SatellitePoint[]>([]);
    const [starlinkSats, setStarlinkSats] = useState<SatellitePoint[]>([]);

    // Pre-cached RGB values to avoid new THREE.Color() allocations every frame
    const satColorsRef = useRef<{ r: number; g: number; b: number }[]>([]);
    const nightColorsRef = useRef<{ r: number; g: number; b: number }[]>([]);
    const colorCache = useRef(new THREE.Color());

    // ── GMST cache: recalcular máximo 1 vez/segundo, no 60 veces/segundo ───
    const gmstCacheRef = useRef<{ value: number; ts: number }>({ value: 0, ts: 0 });

    function getCachedGmst(time: Date): number {
        const now = time.getTime();
        if (Math.abs(now - gmstCacheRef.current.ts) >= 1000) {
            gmstCacheRef.current.value = satellite.gstime(time);
            gmstCacheRef.current.ts = now;
        }
        return gmstCacheRef.current.value;
    }

    // ── Fetch robusto: timeout 8s + 2 reintentos con backoff ────────────────
    async function fetchWithTimeout(url: string, timeoutMs = 8000, retries = 2): Promise<string> {
        for (let attempt = 0; attempt <= retries; attempt++) {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), timeoutMs);
            try {
                const res = await fetch(url, { signal: controller.signal });
                clearTimeout(timer);
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                return await res.text();
            } catch (err) {
                clearTimeout(timer);
                if (attempt === retries) throw err;
                // Backoff exponencial: 1s, 2s
                await new Promise(r => setTimeout(r, 1000 * (attempt + 1)));
            }
        }
        throw new Error('fetchWithTimeout: agotados los reintentos');
    }

    useEffect(() => {
        if (!showSatellites) return;
        let mounted = true;
        const refresh = () => {
            for (const { key } of SATELLITE_OPTIONS) {
                currentOrbit(key).then(orbit => {
                    if (!mounted) return;
                    const [color, size] = markers[key];
                    const sat: SatellitePoint = { name: orbit.name, orbit, satrec: orbit.satrec, color, size, kind: 'special' };
                    setSpecialSats(previous => [sat, ...previous.filter(s => s.orbit?.key !== key)]);
                }).catch(() => { /* Solo se renderizan TLE comprobados y dentro de su vigencia. */ });
            }
        };
        refresh();
        const timer = setInterval(refresh, 2 * 3600000);
        return () => { mounted = false; clearInterval(timer); };
    }, [showSatellites]);

    useEffect(() => {
        setSatelliteInfo({ loadedSpecial: specialSats.length });
    }, [setSatelliteInfo, specialSats.length]);

    // Rebuild color cache whenever satellite lists change (avoid per-frame allocations)
    useEffect(() => {
        const allSats = [...specialSats, ...starlinkSats];
        satColorsRef.current = allSats.map(sat => {
            const c = colorCache.current.set(sat.color);
            return { r: c.r, g: c.g, b: c.b };
        });
        nightColorsRef.current = allSats.map(() => {
            const c = colorCache.current.set('#ff0000');
            return { r: c.r, g: c.g, b: c.b };
        });
    }, [specialSats, starlinkSats]);

    const allSats = useMemo(() => [...specialSats, ...starlinkSats], [specialSats, starlinkSats]);

    useEffect(() => {
        if (!showStarlink) {
            setStarlinkSats([]);
            setSatelliteInfo({ loadedStarlink: 0, visibleStarlink: 0, starlinkStatus: 'idle' });
            return;
        }
        setSatelliteInfo({ starlinkStatus: 'loading' });

        const parseStarlink = (text: string) => {
            const lines = text.split('\n').map(l => l.trim()).filter(l => l.length > 0);
            const records = [];
            for (let i = 0; i < lines.length; i += 3) {
                const l1 = lines[i + 1];
                const l2 = lines[i + 2];
                if (!l1 || !l2 || !l1.startsWith('1 ') || !l2.startsWith('2 ')) continue;
                try {
                    records.push({
                        name: lines[i],
                        satrec: satellite.twoline2satrec(l1, l2),
                        color: '#6ee7b7',
                        size: 7.5,
                        kind: 'starlink' as const
                    });
                } catch {
                    // Omitir TLE malformado sin tumbar todo el lote Starlink
                }
            }
            const cap = STARLINK_CAP_BY_QUALITY[useAppStore.getState().deviceQuality];
            return records.slice(0, cap);
        };

        // Aplicar cache Starlink si está fresco
        const cachedStarlink = loadTLECache('cosmos-atlas-tle-starlink');
        if (cachedStarlink) {
            const capped = parseStarlink(cachedStarlink);
            setStarlinkSats(capped);
            setSatelliteInfo({ loadedStarlink: capped.length, starlinkStatus: 'ok' });
        }

        // Fetch Starlink via proxy interno (evita 403 de Celestrak desde el browser)
        fetchWithTimeout('/api/tle/starlink')
            .then(text => {
                saveTLECache('cosmos-atlas-tle-starlink', text);
                const capped = parseStarlink(text);
                setStarlinkSats(capped);
                setSatelliteInfo({ loadedStarlink: capped.length, starlinkStatus: 'ok' });
            })
            .catch(() => {
                if (!cachedStarlink) {
                    setStarlinkSats([]);
                    setSatelliteInfo({ loadedStarlink: 0, visibleStarlink: 0, starlinkStatus: 'error' });
                }
            });
    }, [setSatelliteInfo, showStarlink]);

    const [satelliteTexture, setSatelliteTexture] = useState<THREE.Texture | null>(null);

    // ── Generador del icono del satélite ────────────────────────────────────
    useEffect(() => {
        const size = 128;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        
        ctx.clearRect(0, 0, size, size);
        ctx.translate(64, 64);
        ctx.rotate(Math.PI / 4); // 45 grados de inclinación
        ctx.translate(-64, -64);
        
        ctx.fillStyle = '#ffffff';
        
        // Paneles solares
        ctx.fillRect(16, 44, 32, 40);
        ctx.fillRect(80, 44, 32, 40);
        
        // Cuadrícula de paneles (usando destination-out para transparencia)
        ctx.globalCompositeOperation = 'destination-out';
        ctx.lineWidth = 3;
        ctx.beginPath();
        // Izquierdo
        ctx.moveTo(16, 64); ctx.lineTo(48, 64);
        ctx.moveTo(32, 44); ctx.lineTo(32, 84);
        // Derecho
        ctx.moveTo(80, 64); ctx.lineTo(112, 64);
        ctx.moveTo(96, 44); ctx.lineTo(96, 84);
        ctx.stroke();
        ctx.globalCompositeOperation = 'source-over';
        
        // Brazos conectores
        ctx.fillRect(48, 60, 32, 8);
        
        // Cuerpo central
        ctx.beginPath();
        ctx.arc(64, 44, 12, 0, Math.PI * 2);
        ctx.arc(64, 84, 12, 0, Math.PI * 2);
        ctx.fillRect(52, 44, 24, 40);
        ctx.fill();
        
        // Antena
        ctx.beginPath();
        ctx.arc(64, 20, 16, Math.PI, 0); 
        ctx.fill();
        ctx.fillRect(61, 20, 6, 12); // mástil
        
        const tex = new THREE.CanvasTexture(canvas);
        tex.colorSpace = THREE.SRGBColorSpace;
        setSatelliteTexture(tex);
        
        return () => {
            tex.dispose();
        };
    }, []);

    const [geometry, material] = useMemo(() => {
        const geom = new THREE.BufferGeometry();
        geom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_SATS * 3), 3));
        geom.setAttribute('color', new THREE.BufferAttribute(new Float32Array(MAX_SATS * 3), 3));
        geom.setAttribute('customSize', new THREE.BufferAttribute(new Float32Array(MAX_SATS), 1));

        const mat = new THREE.PointsMaterial({
            size: 1.0,
            vertexColors: true,
            transparent: true,
            opacity: 1.0,
            sizeAttenuation: false,
            depthWrite: false,
            depthTest: false,
            toneMapped: false,
            blending: THREE.AdditiveBlending,
            map: satelliteTexture,
            alphaTest: 0.05
        });

        mat.onBeforeCompile = (shader) => {
            shader.vertexShader = `
                attribute float customSize;
                ${shader.vertexShader}
            `.replace(
                'gl_PointSize = size;',
                'gl_PointSize = size * customSize;'
            );
        };

        return [geom, mat];
    }, [satelliteTexture]);

    useEffect(() => () => {
        geometry.dispose();
        material.dispose();
    }, [geometry, material]);

    // ── 2. Loop de Propagación y Culling ────────────────────────────────────
    useFrame(() => {
        if (!pointsRef.current || !showSatellites) {
            if (pointsRef.current) pointsRef.current.visible = false;
            return;
        }
        pointsRef.current.visible = true;
        frameCounterRef.current += 1;
        const skip = UPDATE_SKIP_BY_QUALITY[deviceQuality];
        if (skip > 0 && frameCounterRef.current % (skip + 1) !== 0) return;

        const posAttr = geometry.getAttribute('position') as THREE.BufferAttribute;
        const colAttr = geometry.getAttribute('color') as THREE.BufferAttribute;
        const sizAttr = geometry.getAttribute('customSize') as THREE.BufferAttribute;

        let count = 0;
        let visibleSpecial = 0;
        let visibleStarlink = 0;
        const { time: currentTime, observer: currentObserver, settings } = useAppStore.getState();
        const isNight = settings.nightMode;
        const gmst = getCachedGmst(currentTime);
        const observerGd = {
            longitude: satellite.degreesToRadians(currentObserver.lon),
            latitude: satellite.degreesToRadians(currentObserver.lat),
            height: 0
        };

        // Dirección Tierra→Sol en ECI (para detectar satélites eclipsados por la sombra terrestre)
        let sunEciX = 1, sunEciY = 0, sunEciZ = 0;
        try {
            const earthH = Astronomy.HelioVector(Astronomy.Body.Earth, currentTime);
            const len = Math.hypot(earthH.x, earthH.y, earthH.z) || 1;
            sunEciX = -earthH.x / len;
            sunEciY = -earthH.y / len;
            sunEciZ = -earthH.z / len;
        } catch { /* sin cálculo de eclipse si falla efeméride */ }

        const cachedColors = isNight ? nightColorsRef.current : satColorsRef.current;
        renderedSatsRef.current.length = 0;

        allSats.forEach((sat, satIdx) => {
            if (count >= MAX_SATS || (sat.orbit && !orbitValidAt(sat.orbit, currentTime))) return;

            const pv = satellite.propagate(sat.satrec, currentTime);
            if (!pv || !pv.position) return;

            const posEci = pv.position as satellite.EciVec3<number>;
            const posEcf = satellite.eciToEcf(posEci, gmst);
            const look = satellite.ecfToLookAngles(observerGd, posEcf);

            const elevationDeg = THREE.MathUtils.radToDeg(look.elevation);
            const azimuthDeg = (THREE.MathUtils.radToDeg(look.azimuth) + 360) % 360;
            const terrainAltitude = horizonAltitudeAtAzimuth(terrainHorizonRef.current, azimuthDeg);

            if (elevationDeg > terrainAltitude + 0.15) {
                // Iluminación solar del satélite (cilindro de sombra terrestre R ≈ 6371 km)
                const proj = posEci.x * sunEciX + posEci.y * sunEciY + posEci.z * sunEciZ;
                let sunlit = 1.0;
                if (proj < 0) {
                    const perpDistSq = (posEci.x * posEci.x + posEci.y * posEci.y + posEci.z * posEci.z) - proj * proj;
                    const perpDist = Math.sqrt(Math.max(0, perpDistSq));
                    const penumbra = THREE.MathUtils.smoothstep(perpDist, 6000, 6750);
                    // Satélites eclipsados se atenúan suavemente (especiales siguen rastreables)
                    sunlit = sat.kind === 'special' ? THREE.MathUtils.lerp(0.28, 1.0, penumbra) : THREE.MathUtils.lerp(0.14, 1.0, penumbra);
                }

                const el = look.elevation;
                const az = look.azimuth;
                const cosEl = Math.cos(el);
                const x3 = cosEl * Math.sin(az) * RADIUS;
                const y3 = Math.sin(el) * RADIUS;
                const z3 = -cosEl * Math.cos(az) * RADIUS;
                posAttr.setXYZ(count, x3, y3, z3);

                const cachedColor = cachedColors[satIdx];
                if (cachedColor) {
                    colAttr.setXYZ(count, cachedColor.r * sunlit, cachedColor.g * sunlit, cachedColor.b * sunlit);
                }
                sizAttr.setX(count, sat.size * (sunlit < 0.5 ? 0.72 : 1.0));
                renderedSatsRef.current[count] = sat;
                if (sat.kind === 'special') visibleSpecial++;
                else visibleStarlink++;
                count++;
            }
        });

        geometry.setDrawRange(0, count);
        posAttr.needsUpdate = true;
        colAttr.needsUpdate = true;
        sizAttr.needsUpdate = true;

        if (
            visibleSpecial !== prevVisibleRef.current.special ||
            visibleStarlink !== prevVisibleRef.current.starlink
        ) {
            prevVisibleRef.current.special = visibleSpecial;
            prevVisibleRef.current.starlink = visibleStarlink;
            useAppStore.getState().setSatelliteInfo({
                visibleSpecial,
                visibleStarlink,
            });
        }
    });

    return (
        <>
            <points
                ref={pointsRef}
                geometry={geometry}
                material={material}
                renderOrder={6}
                onClick={e => {
                    if (e.index === undefined || e.delta > 6) return;
                    const orbit = renderedSatsRef.current[e.index]?.orbit;
                    if (orbit) { e.stopPropagation(); openSatelliteTrack(orbit.key); }
                }}
                onPointerMove={(e) => {
                    if (e.index === undefined) return;
                    const sat = renderedSatsRef.current[e.index];
                    if (!sat) return;
                    setHoveredSat({
                        name: sat.name,
                        color: sat.color,
                        position: [e.point.x, e.point.y, e.point.z],
                    });
                }}
                onPointerOut={() => setHoveredSat(null)}
            />
            {hoveredSat && (
                <Html position={hoveredSat.position} distanceFactor={120} zIndexRange={[90, 0]}>
                    <div
                        className="accent-label pointer-events-none whitespace-nowrap rounded border bg-[#020814]/90 px-2 py-1 text-[10px] font-bold font-mono tracking-[0.6px] -translate-x-1/2 -translate-y-5"
                        style={{
                            '--accent-color': hoveredSat.color,
                            '--accent-border': `${hoveredSat.color}66`,
                        } as CSSProperties}
                    >
                        {hoveredSat.name}
                    </div>
                </Html>
            )}
        </>
    );
}
