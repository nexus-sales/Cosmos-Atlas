'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useAppStore } from '@/stores/useAppStore';
import { equatorialTo3D } from '@/lib/astronomy/transforms';
import { parseIauBoundaries, type BoundaryPath } from '@/lib/astronomy/iauBoundaries';

const RADIUS = 91.5;
const SUBDIV_DEG = 2.0;

/** Subdivide un segmento (ra1, dec1) → (ra2, dec2) para seguir paralelos/meridianos en la esfera. */
function pushSubdividedSegment(
    vertices: number[],
    a: readonly [number, number],
    b: readonly [number, number],
) {
    let dRa = b[0] - a[0];
    if (dRa > 180) dRa -= 360;
    if (dRa < -180) dRa += 360;
    const dDec = b[1] - a[1];
    const angularSpan = Math.hypot(dRa * Math.cos(((a[1] + b[1]) * 0.5 * Math.PI) / 180), dDec);
    const steps = Math.max(1, Math.ceil(angularSpan / SUBDIV_DEG));

    for (let s = 0; s < steps; s++) {
        const t0 = s / steps;
        const t1 = (s + 1) / steps;
        const ra0 = (a[0] + dRa * t0 + 360) % 360;
        const dec0 = a[1] + dDec * t0;
        const ra1 = (a[0] + dRa * t1 + 360) % 360;
        const dec1 = a[1] + dDec * t1;
        vertices.push(
            ...equatorialTo3D(ra0, dec0, RADIUS),
            ...equatorialTo3D(ra1, dec1, RADIUS),
        );
    }
}

function buildBoundaryGeometry(paths: BoundaryPath[]) {
    const vertices: number[] = [];
    for (const path of paths) {
        for (let index = 1; index < path.length; index++) {
            pushSubdividedSegment(vertices, path[index - 1], path[index]);
        }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    return geometry;
}

/**
 * Límites oficiales IAU subdivididos sobre la esfera y dibujados a trazos
 * discontinuos (estilo Stellarium).
 */
export default function ConstellationBoundaries() {
    const visible = useAppStore((state) => state.settings.showConstellationBoundaries);
    const nightMode = useAppStore((state) => state.settings.nightMode);
    const camFov = useAppStore((state) => state.camFov);
    const [paths, setPaths] = useState<BoundaryPath[]>([]);
    const lineRef = useRef<THREE.LineSegments>(null);

    useEffect(() => {
        if (!visible || paths.length > 0) return;
        const controller = new AbortController();
        void fetch('/iau-boundaries.bin?v=1', { signal: controller.signal })
            .then((response) => {
                if (!response.ok) throw new Error(`HTTP ${response.status}`);
                return response.arrayBuffer();
            })
            .then((buffer) => setPaths(parseIauBoundaries(buffer)))
            .catch((error: unknown) => {
                if (error instanceof DOMException && error.name === 'AbortError') return;
                console.warn('[IAU boundaries] No se pudo cargar la capa:', error);
            });
        return () => controller.abort();
    }, [paths.length, visible]);

    const geometry = useMemo(() => buildBoundaryGeometry(paths), [paths]);
    useEffect(() => {
        if (lineRef.current && geometry.attributes.position?.count) {
            lineRef.current.computeLineDistances();
        }
    }, [geometry]);
    useEffect(() => () => geometry.dispose(), [geometry]);

    if (!visible || paths.length === 0) return null;

    const zoomOpacity = THREE.MathUtils.clamp(THREE.MathUtils.mapLinear(camFov, 95, 35, 0.14, 0.36), 0.14, 0.36);
    return (
        <lineSegments ref={lineRef} geometry={geometry} renderOrder={2}>
            <lineDashedMaterial
                color={nightMode ? '#aa2222' : '#7ea2d4'}
                transparent
                opacity={zoomOpacity}
                dashSize={0.9}
                gapSize={0.8}
                depthTest={true}
                depthWrite={false}
                blending={THREE.AdditiveBlending}
                toneMapped={false}
            />
        </lineSegments>
    );
}
