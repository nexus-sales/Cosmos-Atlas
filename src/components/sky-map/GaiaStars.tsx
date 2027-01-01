'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Html } from '@react-three/drei';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { equatorialTo3D } from '@/lib/astronomy/transforms';
import { useAppStore } from '@/stores/useAppStore';
import { useCatalog } from '@/stores/useCatalogStore';
import { lodForFov } from '@/lib/astronomy/skyZoom';
import { findNamedStarNear } from '@/lib/astronomy/starIdentification';
import { starDayDimming } from '@/lib/astronomy/skyBrightness';
import { sunHorRef } from '@/lib/skyRefs';
import { STAR_FRAGMENT_SHADER, STAR_VERTEX_SHADER } from './starShader';

interface GaiaSource {
    sourceId: string;
    healpix8: number;
    ra: number;
    dec: number;
    mag: number;
    bpRp: number | null;
    pmRa: number | null;
    pmDec: number | null;
}

type LoadState = 'idle' | 'loading' | 'ready' | 'error';
const RADIUS = 97.8;

// Vectores scratch para evitar asignaciones en useFrame
const _camDir = new THREE.Vector3();
const _parentQuatInv = new THREE.Quaternion();
const _tmpColor = new THREE.Color();
const _coolColor = new THREE.Color('#dce8ff');
const _midColor = new THREE.Color('#fff5dc');
const _warmColor = new THREE.Color('#ff8d55');

function gaiaColor(bpRp: number | null) {
    const value = THREE.MathUtils.clamp(bpRp ?? 0.8, -0.5, 3.5);
    if (value < 0) return '#a9c8ff';
    if (value < 0.8) return _tmpColor.copy(_coolColor).lerp(_midColor, value / 0.8).getStyle();
    return _tmpColor.copy(_midColor).lerp(_warmColor, (value - 0.8) / 2.7).getStyle();
}

function applyProperMotion(source: GaiaSource, epochYear: number) {
    const years = epochYear - 2016.0;
    const cosDec = Math.max(0.05, Math.cos(THREE.MathUtils.degToRad(source.dec)));
    return {
        ra: source.ra + ((source.pmRa ?? 0) * years) / (3_600_000 * cosDec),
        dec: source.dec + ((source.pmDec ?? 0) * years) / 3_600_000,
    };
}

function angularDistance(a: { ra: number; dec: number }, b: { ra: number; dec: number }) {
    const av = equatorialTo3D(a.ra, a.dec, 1);
    const bv = equatorialTo3D(b.ra, b.dec, 1);
    const dot = THREE.MathUtils.clamp(av[0] * bv[0] + av[1] * bv[1] + av[2] * bv[2], -1, 1);
    return THREE.MathUtils.radToDeg(Math.acos(dot));
}

export default function GaiaStars() {
    const camFov = useAppStore((state) => state.camFov);
    const quality = useAppStore((state) => state.deviceQuality);
    const date = useAppStore((state) => state.timeMinute);
    const nightMode = useAppStore((state) => state.settings.nightMode);
    const bortleScale = useAppStore((state) => state.settings.bortleScale);
    const setSelectedObject = useAppStore((state) => state.setSelectedObject);
    const catalogStars = useCatalog((state) => state.stars);
    const { camera, gl } = useThree();
    const pointsRef = useRef<THREE.Points>(null);
    const matRef = useRef<THREE.ShaderMaterial>(null);
    const frameRef = useRef(0);
    const lastCenterRef = useRef<{ ra: number; dec: number } | null>(null);
    const [center, setCenter] = useState<{ ra: number; dec: number } | null>(null);
    const [sources, setSources] = useState<GaiaSource[]>([]);
    const [loadState, setLoadState] = useState<LoadState>('idle');

    // Redondear época a 0.1 años (~36 días) para no reconstruir toda la geometría cada minuto
    const pmEpochYear = Math.round(((date.getTime() - Date.UTC(2016, 0, 1, 12)) / 31_557_600_000 + 2016.0) * 10) / 10;

    const lod = useMemo(() => {
        const base = lodForFov(camFov, quality);
        if (!base) return null;
        const pollutionPenalty = (bortleScale - 1) * 0.55;
        const densityFactor = THREE.MathUtils.lerp(1, 0.28, (bortleScale - 1) / 8);
        return {
            ...base,
            mag: Math.max(8, base.mag - pollutionPenalty),
            limit: Math.max(100, Math.round(base.limit * densityFactor)),
        };
    }, [bortleScale, camFov, quality]);

    const uniforms = useMemo(() => ({
        uTime:          { value: 0 },
        uPixelRatio:    { value: 1 },
        uTwinkleScale:  { value: 0.25 },
        uFovScale:      { value: 1 },
        uNightMode:     { value: false },
        uDayDim:        { value: 1 },
        uHdrBoost:      { value: 0.15 },
        uSpikeStrength: { value: 0.0 },
    }), []);

    useFrame((state) => {
        if (matRef.current) {
            matRef.current.uniforms.uTime.value         = state.clock.elapsedTime;
            matRef.current.uniforms.uPixelRatio.value   = Math.min(2, gl.getPixelRatio());
            matRef.current.uniforms.uTwinkleScale.value = THREE.MathUtils.clamp(THREE.MathUtils.mapLinear(camFov, 4, 25, 0.12, 0.45), 0.12, 0.45);
            matRef.current.uniforms.uFovScale.value     = 0.9;
            matRef.current.uniforms.uNightMode.value    = nightMode;
            matRef.current.uniforms.uDayDim.value       = starDayDimming(sunHorRef.alt, 0.02);
        }

        if (!lod || !pointsRef.current?.parent || frameRef.current++ % 20 !== 0) return;
        camera.getWorldDirection(_camDir);
        pointsRef.current.parent.getWorldQuaternion(_parentQuatInv).invert();
        _camDir.applyQuaternion(_parentQuatInv).normalize();
        const next = {
            ra: (THREE.MathUtils.radToDeg(Math.atan2(_camDir.x, _camDir.z)) + 360) % 360,
            dec: THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(_camDir.y, -1, 1))),
        };
        if (!lastCenterRef.current || angularDistance(lastCenterRef.current, next) > lod.radius * 0.28) {
            lastCenterRef.current = next;
            setCenter(next);
        }
    });

    useEffect(() => {
        if (!lod || !center) {
            setSources([]);
            setLoadState('idle');
            return;
        }
        const controller = new AbortController();
        const quantizedRadius = [1, 1.5, 2, 3, 4, 6, 8, 10].find((step) => step >= lod.radius) ?? 10;
        const timer = setTimeout(async () => {
            setLoadState('loading');
            try {
                const query = new URLSearchParams({
                    rev: '3',
                    ra: center.ra.toFixed(5),
                    dec: center.dec.toFixed(5),
                    radius: quantizedRadius.toFixed(3),
                    mag: String(lod.mag),
                    limit: String(lod.limit),
                });
                const response = await fetch(`/api/gaia?${query}`, { signal: controller.signal });
                const payload = await response.json() as { sources?: GaiaSource[] };
                if (!response.ok || !payload.sources) throw new Error('Gaia no disponible');
                setSources(payload.sources);
                setLoadState('ready');
            } catch (error) {
                if ((error as Error).name !== 'AbortError') setLoadState('error');
            }
        }, 1100);
        return () => { clearTimeout(timer); controller.abort(); };
    }, [center, lod]);

    const geometry = useMemo(() => {
        const positions = new Float32Array(sources.length * 3);
        const colors = new Float32Array(sources.length * 3);
        const sizes = new Float32Array(sources.length);
        const distFac = new Float32Array(sources.length);
        sources.forEach((source, index) => {
            const position = applyProperMotion(source, pmEpochYear);
            positions.set(equatorialTo3D(position.ra, position.dec, RADIUS), index * 3);
            _tmpColor.set(gaiaColor(source.bpRp));
            colors[index * 3] = _tmpColor.r;
            colors[index * 3 + 1] = _tmpColor.g;
            colors[index * 3 + 2] = _tmpColor.b;
            // Escala Pogson coherente con Hipparcos/Stars
            const flux = Math.pow(2.512, 7.0 - source.mag);
            sizes[index] = THREE.MathUtils.clamp(0.45 + Math.pow(Math.min(1, flux), 0.45) * 1.9, 0.45, 2.35);
            distFac[index] = THREE.MathUtils.clamp((source.mag - 6.5) / 8.0, 0.2, 1.0);
        });
        const result = new THREE.BufferGeometry();
        result.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        result.setAttribute('color', new THREE.BufferAttribute(colors, 3));
        result.setAttribute('size', new THREE.BufferAttribute(sizes, 1));
        result.setAttribute('distanceFactor', new THREE.BufferAttribute(distFac, 1));
        return result;
    }, [pmEpochYear, sources]);

    useEffect(() => () => geometry.dispose(), [geometry]);
    if (!lod) return <points ref={pointsRef} visible={false} />;

    const selectSource = (event: ThreeEvent<MouseEvent>) => {
        event.stopPropagation();
        if (event.index === undefined) return;
        const source = sources[event.index];
        if (!source) return;
        const position = applyProperMotion(source, pmEpochYear);
        const namedStar = findNamedStarNear(position, catalogStars);
        if (namedStar) {
            setSelectedObject(namedStar);
            return;
        }
        setSelectedObject({
            name: `Fuente DR3 ${source.sourceId}`,
            ra: position.ra, dec: position.dec, mag: source.mag,
            magnitudeBand: 'G',
            constellation: `Catálogo Gaia DR3 · HEALPix 8/${source.healpix8}`,
            desc: `Estrella sin nombre propio registrado en el catálogo nominal de la app. Magnitud G (banda ancha). Fuente astrométrica Gaia DR3, época 2016.0. BP−RP ${source.bpRp?.toFixed(2) ?? 'sin dato'}; movimiento propio aplicado a la fecha mostrada.`,
            color: gaiaColor(source.bpRp), baseSize: 1, kind: 'star',
        });
    };

    return (
        <group>
            <points ref={pointsRef} geometry={geometry} onClick={selectSource} renderOrder={0}>
                <shaderMaterial
                    ref={matRef}
                    vertexShader={STAR_VERTEX_SHADER}
                    fragmentShader={STAR_FRAGMENT_SHADER}
                    uniforms={uniforms}
                    transparent
                    depthWrite={false}
                    blending={THREE.AdditiveBlending}
                />
            </points>
            <Html fullscreen style={{ pointerEvents: 'none' }} zIndexRange={[5, 0]}>
                <div className="pointer-events-none absolute bottom-4 left-24 hidden rounded border border-white/10 bg-black/55 px-2 py-1 font-mono text-[8px] text-white/45 backdrop-blur-sm md:block">
                    {loadState === 'loading' ? 'GAIA DR3 · consultando ESA…' : loadState === 'error' ? 'GAIA DR3 no disponible · Hipparcos activo' : `GAIA DR3 · LOD ${lod.level} · ${sources.length.toLocaleString('es-ES')} fuentes`}
                </div>
            </Html>
        </group>
    );
}
