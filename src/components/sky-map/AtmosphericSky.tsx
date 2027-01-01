'use client';

import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useAppStore } from '@/stores/useAppStore';
import { lunarSkyGlow } from '@/lib/astronomy/skyBrightness';
import { moonHorRef, sunHorRef } from '@/lib/skyRefs';

const SKY_VERTEX_SHADER = `
    varying vec3 vWorldPosition;
    void main() {
        vWorldPosition = (modelMatrix * vec4(position, 1.0)).xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
`;

const SKY_FRAGMENT_SHADER = `
    uniform vec3 uSunPos;
    uniform vec3 uMoonPos;
    uniform float uMoonGlow;
    uniform float uBortle;
    uniform float uSuppression;
    uniform bool uNightMode;
    varying vec3 vWorldPosition;

    const vec3 ZenithBlue  = vec3(0.032, 0.145, 0.48);
    const vec3 HorizonBlue = vec3(0.18, 0.34, 0.56);
    const vec3 OzoneTint   = vec3(0.035, 0.055, 0.16);
    const vec3 SpaceBlack  = vec3(0.001, 0.002, 0.006);

    // Colores reales de contaminación lumínica (sodio + LED urbano)
    const vec3 LightPollutionLow  = vec3(0.025, 0.018, 0.010);
    const vec3 LightPollutionHigh = vec3(0.18, 0.11, 0.055);

    void main() {
        vec3 viewDir = normalize(vWorldPosition);
        vec3 sunDir  = normalize(uSunPos);
        vec3 moonDir = normalize(uMoonPos);

        float cosTheta    = dot(viewDir, sunDir);
        float zenithAngle = max(0.0, viewDir.y);
        float sunAlt      = sunDir.y;

        // Masa de aire aproximada (Kasten-Young simplificada)
        float airmass = 1.0 / max(0.08, zenithAngle + 0.035);
        float horizonT = clamp(1.0 - exp(-max(0.0, airmass - 1.0) * 0.22), 0.0, 1.0);

        // ── Scattering Rayleigh + Mie diurno ────────────────────────────────
        float rPhase = 0.75 * (1.0 + cosTheta * cosTheta);
        vec3 rayleigh = mix(ZenithBlue, HorizonBlue, horizonT) * (0.65 + 0.35 * rPhase);

        // Henyey-Greenstein Mie (g = 0.76) para aureola solar
        float g = 0.76;
        float g2 = g * g;
        float mPhase = (1.0 - g2) / max(0.001, pow(1.0 + g2 - 2.0 * g * cosTheta, 1.5) * 12.566);
        float sunElevationBoost = smoothstep(-0.18, 0.35, sunAlt);
        vec3 mie = vec3(1.0, 0.90, 0.72) * mPhase * (0.04 + 0.14 * horizonT) * sunElevationBoost;

        float dayFactor = smoothstep(-0.22, 0.18, sunAlt);

        // ── Crepúsculo: banda de ozono (azul cobalto profundo) ──────────────
        float twilightPeak = smoothstep(-0.30, -0.06, sunAlt) * (1.0 - smoothstep(-0.02, 0.16, sunAlt));
        vec3 twilightBlue = OzoneTint * twilightPeak * (0.55 + 0.75 * (1.0 - zenithAngle));

        // ── Resplandor solar en el horizonte (amanecer / atardecer) ─────────
        float sunGlowHorizon = pow(max(0.0, cosTheta), 5.0) * exp(-zenithAngle * 5.2);
        vec3 sunsetGlow = vec3(1.05, 0.36, 0.10) * sunGlowHorizon * twilightPeak * 1.45;
        vec3 horizonBand = vec3(0.75, 0.32, 0.16) * exp(-zenithAngle * 9.0) * twilightPeak * 0.42;

        // ── Cinturón de Venus y sombra de la Tierra (opuesto al Sol) ────────
        float antiSolar = pow(max(0.0, -cosTheta), 2.5);
        float beltPeak = smoothstep(-0.16, -0.02, sunAlt) * (1.0 - smoothstep(0.02, 0.14, sunAlt));
        float beltHeight = smoothstep(0.04, 0.14, zenithAngle) * (1.0 - smoothstep(0.14, 0.32, zenithAngle));
        float earthShadow = smoothstep(0.0, 0.12, 0.12 - zenithAngle);
        vec3 venusBelt = vec3(0.42, 0.19, 0.28) * antiSolar * beltPeak * beltHeight * 0.55;
        vec3 shadowBand = vec3(0.012, 0.022, 0.06) * antiSolar * beltPeak * earthShadow;

        // ── Contaminación lumínica nocturna (escala Bortle) ─────────────────
        float pollutionT = clamp((uBortle - 2.0) / 7.0, 0.0, 1.0);
        vec3 pollutionColor = mix(LightPollutionLow, LightPollutionHigh, pollutionT);
        float horizonSpread = mix(7.5, 1.5, pollutionT);
        float horizonGlow = exp(-zenithAngle * horizonSpread);
        float skyFloor = pollutionT * pollutionT * 0.045;
        vec3 lightPollution = pollutionColor * (horizonGlow * pollutionT * 0.55 + skyFloor);

        // ── Resplandor lunar atmosférico ────────────────────────────────────
        float moonSep = max(0.0, dot(viewDir, moonDir));
        float moonAureole = pow(moonSep, 36.0) * 0.10
                          + pow(moonSep, 220.0) * 0.22
                          + exp(-zenithAngle * 4.5) * 0.035;
        vec3 moonScatter = vec3(0.58, 0.69, 0.92) * moonAureole * uMoonGlow;

        // Composición final en espacio lineal (sin doble tone mapping)
        vec3 nightSky = SpaceBlack + lightPollution * (1.0 - dayFactor * 0.85) + moonScatter * (1.0 - dayFactor);
        vec3 daySky = rayleigh + mie;
        vec3 finalColor = mix(nightSky, daySky, dayFactor)
                        + twilightBlue
                        + sunsetGlow
                        + horizonBand
                        + venusBelt
                        - shadowBand * (1.0 - dayFactor);
        finalColor = max(finalColor, vec3(0.0));

        if (uNightMode) {
            float lum = dot(finalColor, vec3(0.299, 0.587, 0.114));
            finalColor = vec3(lum * 0.65, 0.0, 0.0);
        }

        // Transición suave justo en el horizonte (mantiene el brillo real cerca de 0°)
        float horizonFade = smoothstep(-0.04, 0.025, viewDir.y);
        float alpha = clamp(uSuppression * horizonFade, 0.0, 1.0);

        gl_FragColor = vec4(finalColor, alpha);
    }
`;

export default function AtmosphericSky() {
    const meshRef = useRef<THREE.Mesh>(null);
    const camFov = useAppStore((s) => s.camFov);
    const viewMode = useAppStore((s) => s.viewMode);
    const nightMode = useAppStore((s) => s.settings.nightMode);
    const pointerDownRef = useRef<{ x: number; y: number } | null>(null);
    const setSelectedObject = useAppStore((s) => s.setSelectedObject);
    const setTargetedObject = useAppStore((s) => s.setTargetedObject);
    const sunPos = useMemo(() => new THREE.Vector3(100, 0, 0), []);
    const moonPos = useMemo(() => new THREE.Vector3(0, -1, 0), []);

    const uniforms = useMemo(() => ({
        uSunPos: { value: sunPos },
        uMoonPos: { value: moonPos },
        uMoonGlow: { value: 0 },
        uBortle: { value: 4 },
        uSuppression: { value: 1.0 },
        uNightMode: { value: false },
    }), [moonPos, sunPos]);

    useFrame((state) => {
        if (!meshRef.current) return;

        // Mantener contraste suave incluso al hacer zoom (sin apagar la atmósfera de golpe)
        const suppression = THREE.MathUtils.clamp(
            THREE.MathUtils.mapLinear(camFov, 45, 5, 1.0, 0.25),
            0.25, 1.0
        );
        // eslint-disable-next-line react-hooks/immutability
        uniforms.uSuppression.value = suppression;
        uniforms.uBortle.value = useAppStore.getState().settings.bortleScale;
        uniforms.uNightMode.value = nightMode;

        // Reutiliza sunHorRef y moonHorRef actualizados 1x/s por SunLight en SkyCanvas
        const el = THREE.MathUtils.degToRad(sunHorRef.alt);
        const az = THREE.MathUtils.degToRad(sunHorRef.az);
        uniforms.uSunPos.value.set(
            Math.cos(el) * Math.sin(az),
            Math.sin(el),
            -Math.cos(el) * Math.cos(az)
        );

        const moonEl = THREE.MathUtils.degToRad(moonHorRef.alt);
        const moonAz = THREE.MathUtils.degToRad(moonHorRef.az);
        uniforms.uMoonPos.value.set(
            Math.cos(moonEl) * Math.sin(moonAz),
            Math.sin(moonEl),
            -Math.cos(moonEl) * Math.cos(moonAz),
        );
        uniforms.uMoonGlow.value = lunarSkyGlow(moonHorRef.alt, moonHorRef.illuminatedFraction);

        meshRef.current.position.copy(state.camera.position);
    });

    if (viewMode === 'camera') return null;

    return (
        <mesh
            ref={meshRef}
            renderOrder={-5}
            onPointerDown={(e) => {
                pointerDownRef.current = { x: e.nativeEvent.clientX, y: e.nativeEvent.clientY };
            }}
            onClick={(e) => {
                e.stopPropagation();
                const start = pointerDownRef.current;
                pointerDownRef.current = null;
                if (!start || e.delta > 6 || Math.hypot(e.nativeEvent.clientX - start.x, e.nativeEvent.clientY - start.y) > 6) return;
                setSelectedObject(null);
                setTargetedObject(null);
            }}
        >
            <sphereGeometry args={[115, 64, 48]} />
            <shaderMaterial
                vertexShader={SKY_VERTEX_SHADER}
                fragmentShader={SKY_FRAGMENT_SHADER}
                uniforms={uniforms}
                side={THREE.BackSide}
                depthWrite={false}
                transparent={true}
            />
        </mesh>
    );
}
