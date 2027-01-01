'use client';

/**
 * HipparcosStars.tsx
 * Renderiza el catálogo Hipparcos completo (~15.000 estrellas hasta mag 7)
 * usando el shader HDR unificado de starShader.ts (AdditiveBlending, extinción,
 * enrojecimiento, centelleo físico, uPixelRatio y modo noche real).
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { starDayDimming } from '@/lib/astronomy/skyBrightness';
import { sunHorRef } from '@/lib/skyRefs';
import { equatorialTo3D } from '@/lib/astronomy/transforms';
import { loadHipparcos, bvToHex, type HipStar } from '@/lib/astronomy/hipparcos';
import { useAppStore } from '@/stores/useAppStore';
import { useCatalog } from '@/stores/useCatalogStore';
import { findNamedStarNear } from '@/lib/astronomy/starIdentification';
import { STAR_FRAGMENT_SHADER, STAR_VERTEX_SHADER } from './starShader';

const RADIUS = 98;

/** Convierte la lista de HipStar en BufferGeometry + ShaderMaterial */
function buildGeometry(stars: HipStar[]): [THREE.BufferGeometry, THREE.ShaderMaterial] {
    const n = stars.length;
    const pos     = new Float32Array(n * 3);
    const col     = new Float32Array(n * 3);
    const sz      = new Float32Array(n);
    const distFac = new Float32Array(n);

    const tmpColor = new THREE.Color();
    const refMag   = -1.5;

    for (let i = 0; i < n; i++) {
        const star = stars[i];
        const p = equatorialTo3D(star.ra, star.dec, RADIUS);
        pos[i * 3]     = p[0];
        pos[i * 3 + 1] = p[1];
        pos[i * 3 + 2] = p[2];

        tmpColor.set(bvToHex(star.bv));
        col[i * 3]     = tmpColor.r;
        col[i * 3 + 1] = tmpColor.g;
        col[i * 3 + 2] = tmpColor.b;

        const brightness = Math.pow(2.512, refMag - star.mag);
        const normB      = Math.min(1.0, brightness);
        sz[i]            = 0.55 + Math.pow(normB, 0.45) * 5.2;
        distFac[i]       = Math.min(1.0, Math.max(0.0, (star.mag + 1.5) / 8.5));
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position',       new THREE.BufferAttribute(pos,     3));
    geom.setAttribute('color',          new THREE.BufferAttribute(col,     3));
    geom.setAttribute('size',           new THREE.BufferAttribute(sz,      1));
    geom.setAttribute('distanceFactor', new THREE.BufferAttribute(distFac, 1));

    const mat = new THREE.ShaderMaterial({
        vertexShader:   STAR_VERTEX_SHADER,
        fragmentShader: STAR_FRAGMENT_SHADER,
        uniforms: {
            uTime:          { value: 0 },
            uPixelRatio:    { value: 1 },
            uTwinkleScale:  { value: 1 },
            uFovScale:      { value: 1 },
            uNightMode:     { value: false },
            uDayDim:        { value: 1 },
            uHdrBoost:      { value: 0.75 },
            uSpikeStrength: { value: 0.0 },
        },
        transparent: true,
        depthWrite:  false,
        blending:    THREE.AdditiveBlending,
    });

    return [geom, mat];
}

export default function HipparcosStars() {
    const bortleScale       = useAppStore(s => s.settings.bortleScale);
    const nightMode         = useAppStore(s => s.settings.nightMode);
    const deviceQuality     = useAppStore(s => s.deviceQuality);
    const camFov            = useAppStore(s => s.camFov);
    const setSelectedObject = useAppStore(s => s.setSelectedObject);
    const catalogStars      = useCatalog(s => s.stars);
    const { gl }            = useThree();

    const [allStars, setAllStars] = useState<HipStar[]>([]);
    const pointsRef = useRef<THREE.Points>(null);

    useEffect(() => {
        let alive = true;
        loadHipparcos()
            .then((stars) => { if (alive) setAllStars(stars); })
            .catch(() => { /* fallback silencioso: Stars.tsx sigue activo */ });
        return () => { alive = false; };
    }, []);

    const qualityOffset = deviceQuality === 'low' ? -2.0 : deviceQuality === 'medium' ? -1.0 : 0;
    const limitingMag = 7.0 - (bortleScale - 1) * 0.6 + qualityOffset;

    const [geometry, material, visibleStars] = useMemo(() => {
        if (allStars.length === 0) return [null, null, [] as HipStar[]];
        const filtered = allStars.filter(s => s.mag <= limitingMag);
        const [nextGeometry, nextMaterial] = buildGeometry(filtered);
        return [nextGeometry, nextMaterial, filtered] as const;
    }, [allStars, limitingMag]);

    useEffect(() => {
        return () => {
            geometry?.dispose();
            material?.dispose();
        };
    }, [geometry, material]);

    useFrame((state) => {
        if (!material) return;
        const mat = material as THREE.ShaderMaterial;
        // eslint-disable-next-line react-hooks/immutability
        mat.uniforms.uTime.value         = state.clock.elapsedTime;
        mat.uniforms.uPixelRatio.value   = Math.min(2, gl.getPixelRatio());
        mat.uniforms.uTwinkleScale.value = THREE.MathUtils.clamp(THREE.MathUtils.mapLinear(camFov, 15, 65, 0.2, 0.85), 0.2, 0.85);
        mat.uniforms.uFovScale.value     = THREE.MathUtils.clamp(THREE.MathUtils.mapLinear(camFov, 90, 8, 0.9, 1.2), 0.9, 1.2);
        mat.uniforms.uNightMode.value    = nightMode;
        mat.uniforms.uDayDim.value       = starDayDimming(sunHorRef.alt, 0.12);
    });

    const selectHipStar = (event: ThreeEvent<MouseEvent>) => {
        event.stopPropagation();
        if (event.index === undefined) return;
        const star = visibleStars[event.index];
        if (!star) return;
        const namedStar = findNamedStarNear(star, catalogStars);
        if (namedStar) {
            setSelectedObject(namedStar);
            return;
        }
        setSelectedObject({
            name: `HIP ${star.hip}`,
            ra: star.ra,
            dec: star.dec,
            mag: star.mag,
            constellation: 'Catálogo Hipparcos',
            desc: `Estrella del catálogo Hipparcos. Índice de color B−V ${star.bv.toFixed(2)}.`,
            color: bvToHex(star.bv),
            baseSize: 1,
            kind: 'star',
        });
    };

    if (!geometry || !material) return null;

    return (
        <points
            ref={pointsRef}
            geometry={geometry}
            material={material}
            renderOrder={0}
            onClick={selectHipStar}
        />
    );
}
