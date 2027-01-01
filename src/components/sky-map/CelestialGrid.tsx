'use client';

import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { equatorialTo3D } from '@/lib/astronomy/transforms';
import { useAppStore } from '@/stores/useAppStore';

const GRID_VERTEX_SHADER = `
    varying float vDistance;
    varying float vIsEquator;
    attribute float aIsEquator;
    void main() {
        vIsEquator = aIsEquator;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        vDistance = -mvPosition.z;
        gl_Position = projectionMatrix * mvPosition;
    }
`;

const GRID_FRAGMENT_SHADER = `
    uniform vec3 uColor;
    uniform float uOpacity;
    uniform float uTime;
    varying float vDistance;
    varying float vIsEquator;

    void main() {
        // Pulso sutil y refuerzo en el ecuador celeste
        float pulse = sin(uTime * 1.5) * 0.08 + 0.92;
        float eqBoost = mix(1.0, 1.9, vIsEquator);
        // Fade out por distancia para evitar moiré en el horizonte
        float distFade = smoothstep(120.0, 60.0, vDistance);

        gl_FragColor = vec4(uColor, clamp(uOpacity * eqBoost * pulse * distFade, 0.0, 1.0));
    }
`;

/**
 * Celestial Grid (RA/Dec) batched into a single LineSegments draw call
 * so all lines share one material/uniform update and GPU memory is disposed cleanly.
 */
export default function CelestialGrid() {
    const RADIUS = 92;
    const materialRef = useRef<THREE.ShaderMaterial>(null);

    const geometry = useMemo(() => {
        const pts: number[] = [];
        const isEq: number[] = [];

        const pushSegment = (a: [number, number, number], b: [number, number, number], equator: boolean) => {
            pts.push(a[0], a[1], a[2], b[0], b[1], b[2]);
            const v = equator ? 1 : 0;
            isEq.push(v, v);
        };

        // Paralelos de declinación (cada 15°)
        for (let dec = -75; dec <= 75; dec += 15) {
            const equator = dec === 0;
            for (let ra = 0; ra < 360; ra += 2) {
                pushSegment(
                    equatorialTo3D(ra, dec, RADIUS),
                    equatorialTo3D(ra + 2, dec, RADIUS),
                    equator
                );
            }
        }

        // Meridianos de ascensión recta (cada 15° / 1h)
        for (let ra = 0; ra < 360; ra += 15) {
            for (let dec = -90; dec < 90; dec += 2) {
                pushSegment(
                    equatorialTo3D(ra, dec, RADIUS),
                    equatorialTo3D(ra, dec + 2, RADIUS),
                    false
                );
            }
        }

        const geom = new THREE.BufferGeometry();
        geom.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
        geom.setAttribute('aIsEquator', new THREE.Float32BufferAttribute(isEq, 1));
        return geom;
    }, []);

    useEffect(() => () => { geometry.dispose(); }, [geometry]);

    const nightMode = useAppStore((state) => state.settings.nightMode);
    const gridColor = useMemo(() => new THREE.Color(nightMode ? '#ff2222' : '#00f2ff'), [nightMode]);
    const gridOpacity = nightMode ? 0.16 : 0.22;

    const uniforms = useMemo(() => ({
        uColor: { value: gridColor.clone() },
        uOpacity: { value: gridOpacity },
        uTime: { value: 0 },
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }), []);

    useEffect(() => {
        if (!materialRef.current) return;
        materialRef.current.uniforms.uColor.value.copy(gridColor);
        materialRef.current.uniforms.uOpacity.value = gridOpacity;
    }, [gridColor, gridOpacity]);

    useFrame(({ clock }) => {
        if (materialRef.current) {
            materialRef.current.uniforms.uTime.value = clock.getElapsedTime();
        }
    });

    return (
        <lineSegments name="CelestialGrid" geometry={geometry}>
            <shaderMaterial
                ref={materialRef}
                vertexShader={GRID_VERTEX_SHADER}
                fragmentShader={GRID_FRAGMENT_SHADER}
                uniforms={uniforms}
                transparent
                depthTest={true}
                depthWrite={false}
            />
        </lineSegments>
    );
}
