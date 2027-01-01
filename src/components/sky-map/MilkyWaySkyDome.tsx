'use client';

import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { useAppStore } from '@/stores/useAppStore';
import { equatorialTo3D } from '@/lib/astronomy/transforms';
import { lunarSkyGlow } from '@/lib/astronomy/skyBrightness';
import { moonHorRef, sunHorRef } from '@/lib/skyRefs';

// ─── Galactic coordinate rotation ────────────────────────────────────────────
const GALACTIC_NORTH = new THREE.Vector3(...equatorialTo3D(192.85948, 27.12825, 1)).normalize();
const GALACTIC_CENTER = new THREE.Vector3(...equatorialTo3D(266.4051, -28.936175, 1)).normalize();
const GALACTIC_X = new THREE.Vector3().crossVectors(GALACTIC_NORTH, GALACTIC_CENTER).normalize();
const GALACTIC_Z = new THREE.Vector3().crossVectors(GALACTIC_X, GALACTIC_NORTH).normalize();
const galacticRotation = new THREE.Euler().setFromRotationMatrix(
    new THREE.Matrix4().makeBasis(GALACTIC_X, GALACTIC_NORTH, GALACTIC_Z)
);

const vertexShader = `
varying vec2  vUv;
varying float vWorldY;

void main() {
    // Invertir U para lectura correcta desde el interior (BackSide)
    vUv = vec2(1.0 - uv.x, uv.y);
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldY = worldPos.y;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const fragmentShader = `
uniform sampler2D uTexture;
uniform float     uNightFactor;
uniform float     uBortle;
uniform float     uMoonWash;
uniform float     uZoomFade;
uniform bool      uNightMode;

varying vec2  vUv;
varying float vWorldY;

void main() {
    vec3 rgb = texture2D(uTexture, vUv).rgb;

    // En espacio lineal: curva suave de contraste galáctico sin recortar el polvo oscuro
    float lum  = dot(rgb, vec3(0.299, 0.587, 0.114));
    float mask = smoothstep(0.0025, 0.06, lum);

    // Desvanecimiento suave cerca del horizonte (conserva algo de visibilidad en modo atlas)
    float horizonFade = mix(0.18, 1.0, smoothstep(-10.0, 22.0, vWorldY));

    // Contraste y calidez sutil en el núcleo galáctico
    vec3 color = pow(max(rgb, vec3(0.0)), vec3(0.90)) * 1.35;

    if (uNightMode) {
        float rl = dot(color, vec3(0.299, 0.587, 0.114));
        color = vec3(rl * 0.9, 0.0, 0.0);
    }

    float pollutionT = clamp((uBortle - 1.0) / 8.0, 0.0, 1.0);
    float skyQuality = mix(1.0, 0.06, smoothstep(0.2, 0.95, pollutionT));
    float strength = mask * horizonFade * uNightFactor * skyQuality * uMoonWash * uZoomFade;

    // AdditiveBlending (SRC_ALPHA, ONE): alpha=1.0 evita cuadrar strength^2
    gl_FragColor = vec4(color * strength, 1.0);
}
`;

export default function MilkyWaySkyDome() {
    const viewMode = useAppStore(s => s.viewMode);
    const textureRef = useRef<THREE.Texture | null>(null);

    const uniforms = useMemo(() => ({
        uTexture:     { value: null as THREE.Texture | null },
        uNightFactor: { value: 1.0 },
        uBortle:      { value: 4.0 },
        uMoonWash:    { value: 1.0 },
        uZoomFade:    { value: 1.0 },
        uNightMode:   { value: false },
    }), []);

    useEffect(() => {
        let alive = true;
        const loader = new THREE.TextureLoader();
        loader.load(
            '/textures/milkyway.jpg',
            (tex) => {
                if (!alive) {
                    tex.dispose();
                    return;
                }
                tex.colorSpace      = THREE.SRGBColorSpace;
                tex.wrapS           = THREE.RepeatWrapping;
                tex.wrapT           = THREE.ClampToEdgeWrapping;
                tex.minFilter       = THREE.LinearMipmapLinearFilter;
                tex.magFilter       = THREE.LinearFilter;
                tex.generateMipmaps = true;
                textureRef.current  = tex;
                uniforms.uTexture.value = tex;
            },
            undefined,
            () => {
                uniforms.uTexture.value = null;
            }
        );

        return () => {
            alive = false;
            if (textureRef.current) {
                textureRef.current.dispose();
                textureRef.current = null;
            }
            uniforms.uTexture.value = null;
        };
    }, [uniforms]);

    useFrame(() => {
        const { settings, camFov } = useAppStore.getState();
        // eslint-disable-next-line react-hooks/immutability
        uniforms.uBortle.value = settings.bortleScale;
        uniforms.uNightMode.value = settings.nightMode;
        uniforms.uZoomFade.value = THREE.MathUtils.clamp(
            THREE.MathUtils.mapLinear(camFov, 14, 36, 0, 1), 0, 1
        );

        // Reutiliza sunHorRef y moonHorRef actualizados 1x/s por SunLight (sin allocs por frame)
        const nightFactor = Math.max(0.03, 1.0 - THREE.MathUtils.smoothstep(sunHorRef.alt, -16, -4));
        const moonGlow = lunarSkyGlow(moonHorRef.alt, moonHorRef.illuminatedFraction);
        const moonWash = THREE.MathUtils.clamp(1.0 - moonGlow * 0.58, 0.35, 1.0);

        uniforms.uNightFactor.value = nightFactor;
        uniforms.uMoonWash.value = moonWash;
    });

    if (viewMode === 'camera') return null;

    return (
        <group rotation={galacticRotation}>
            <mesh renderOrder={-4}>
                <sphereGeometry args={[190, 64, 64]} />
                <shaderMaterial
                    uniforms={uniforms}
                    vertexShader={vertexShader}
                    fragmentShader={fragmentShader}
                    transparent
                    depthWrite={false}
                    depthTest={false}
                    blending={THREE.AdditiveBlending}
                    side={THREE.BackSide}
                />
            </mesh>
        </group>
    );
}
