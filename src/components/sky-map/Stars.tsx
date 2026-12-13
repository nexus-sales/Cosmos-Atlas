'use client';

import { useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import { STARS } from '@/data/stars';
import { equatorialTo3D, equToHor } from '@/lib/astronomy/transforms';
import { useAppStore } from '@/stores/useAppStore';
import type { ThreeEvent } from '@react-three/fiber';
import { sunHorRef } from '@/lib/skyRefs';
import { starDayDimming } from '@/lib/astronomy/skyBrightness';
import { GUIDE_POINT_PATTERN } from '@/lib/astronomy/starIdentification';
import { sightLine } from '@/lib/astronomy/horizonProfile';
import { useTerrain } from '@/hooks/useTerrain';

const starVertexShader = `
  attribute float size;
  attribute vec3 color;
  attribute float varAmp;
  attribute float varPer;
  attribute float varPha;
  attribute float distanceFactor;
  varying vec3 vColor;
  varying float vOpacity;
  varying float vSize;
  varying float vAirmass;
  uniform float uTime;
  uniform float uTimeSec;

  void main() {
    vColor = color;
    vSize = size;

    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    float altitude = worldPosition.y / length(worldPosition.xyz);
    float airmass = 1.0 / max(0.08, altitude);

    float varFactor = 1.0;
    if (varAmp > 0.0 && varPer > 0.0) {
      float phase = 6.2832 * uTimeSec / varPer + varPha;
      varFactor = 1.0 - varAmp * 0.4 * (1.0 - sin(phase));
    }

    float depthFactor = 1.0 - distanceFactor * 0.2;

    float twinkleSpeed = 2.0 + airmass * 0.3;
    float twinkleAmp = 0.15 + airmass * 0.1;
    float noise = sin(uTime * twinkleSpeed + position.x * 50.0) * 0.6
                + sin(uTime * twinkleSpeed * 0.7 + position.y * 50.0) * 0.4;
    // Extinción atmosférica: las estrellas cerca del horizonte se atenúan
    // exp(-k*(X-1)) con k=0.28 → ~1 mag a X=5 (h≈12°), ~2 mag a X=10 (h≈6°)
    float extinction = exp(-0.28 * max(0.0, airmass - 1.0));
    vOpacity = varFactor * depthFactor * ((1.0 - twinkleAmp) + twinkleAmp * noise) * extinction;
    vAirmass = airmass;

    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = size * 1.5 * (vOpacity * 0.3 + 0.7) * (1000.0 / -mvPosition.z);
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const starFragmentShader = `
  varying vec3 vColor;
  varying float vOpacity;
  varying float vSize;
  varying float vAirmass;
  uniform bool uNightMode;
  uniform float uDayDim;

  void main() {
    float r = distance(gl_PointCoord, vec2(0.5));
    if (r > 0.5) discard;

    vec3 baseColor = vColor;
    if (uNightMode) {
        float lum = dot(vColor, vec3(0.299, 0.587, 0.114));
        baseColor = vec3(lum * 2.0, 0.0, 0.0);
    }

    float core = exp(-r * 8.0) * 2.0;
    float halo = exp(-r * 15.0) * 0.4;

    vec2 centered = gl_PointCoord - vec2(0.5);
    float spikeX = exp(-abs(centered.x) * 60.0) * exp(-abs(centered.y) * 4.0);
    float spikeY = exp(-abs(centered.y) * 60.0) * exp(-abs(centered.x) * 4.0);
    float brightFactor = smoothstep(4.0, 9.0, vSize);
    float spikes = (spikeX + spikeY) * 0.15 * brightFactor;

    float finalAlpha = (core + halo + spikes) * vOpacity * uDayDim;
    vec3 finalColor = mix(baseColor, vec3(1.0), core * 0.5);

    gl_FragColor = vec4(finalColor, clamp(finalAlpha, 0.0, 1.0));
  }
`;

const RADIUS = 98;

// ── Umbral de raycasting adaptativo al FOV ───────────────────────────────────
// A FOV ancho (cielo completo) usamos un umbral grande para facilitar el click.
// A FOV estrecho (zoom) lo reducimos para evitar seleccionar la estrella equivocada.
function getRaycastThreshold(fov: number): number {
    const touchBoost = typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0 ? 1.35 : 1;
    // mapLinear: FOV 80° → threshold 4.0 | FOV 10° → threshold 0.8
    return THREE.MathUtils.clamp(
        THREE.MathUtils.mapLinear(fov, 80, 10, 4.0, 0.8),
        0.8, 4.0
    ) * touchBoost;
}

function DynamicStarLabels({
    visibleStars,
    starPositions,
    above,
}: {
    visibleStars: typeof STARS;
    starPositions: [number, number, number][];
    above: boolean[];
}) {
    const layer = useRef<HTMLCanvasElement>(null);
    const group = useRef<THREE.Group>(null);
    const projected = useMemo(() => new THREE.Vector3(), []);
    const matrix = useMemo(() => new THREE.Matrix4(), []);
    const nightMode = useAppStore(s => s.settings.nightMode);

    // Una sola superficie para todos los nombres. El vuelo o el cambio de hora
    // no debe montar y desmontar cientos de raíces React independientes.
    useFrame(({ camera, size, gl }) => {
        const canvas = layer.current;
        if (!canvas || !group.current || !size.width || !size.height) return;
        const ratio = Math.min(2, gl.getPixelRatio());
        const width = Math.round(size.width * ratio), height = Math.round(size.height * ratio);
        if (canvas.width !== width || canvas.height !== height) {
            canvas.width = width;
            canvas.height = height;
        }
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
        ctx.clearRect(0, 0, size.width, size.height);
        ctx.font = '500 11px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = nightMode ? '#ff5555' : '#e0e8ff';
        ctx.shadowColor = '#000';
        ctx.shadowBlur = 3;
        const fov = (camera as THREE.PerspectiveCamera).fov;
        const threshold = THREE.MathUtils.mapLinear(fov, 75, 20, 1.2, 5);
        const opacity = THREE.MathUtils.clamp((80 - fov) / 30, 0.1, 1);
        group.current.updateWorldMatrix(true, false);
        matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(group.current.matrixWorld);
        for (let i = 0; i < visibleStars.length; i++) {
            const star = visibleStars[i];
            if (!above[i] || star.mag > threshold || GUIDE_POINT_PATTERN.test(star.name)) continue;
            projected.fromArray(starPositions[i]).applyMatrix4(matrix);
            if (Math.abs(projected.z) > 1 || Math.abs(projected.x) > 1 || Math.abs(projected.y) > 1) continue;
            ctx.globalAlpha = THREE.MathUtils.clamp((threshold - star.mag) / 1.5, 0, 1) * opacity;
            ctx.fillText(star.name, (1 + projected.x) * size.width / 2, (1 - projected.y) * size.height / 2 + 17);
        }
    });

    return (
        <group ref={group}>
            <Html fullscreen style={{ pointerEvents: 'none' }} zIndexRange={[8, 0]}>
                <canvas aria-hidden="true" ref={layer} className="block h-full w-full" />
            </Html>
        </group>
    );
}

export default function Stars() {
    const pointsRef = useRef<THREE.Points>(null);
    const tapRef = useRef<{ index: number; x: number; y: number; t: number } | null>(null);
    const bortleScale = useAppStore(s => s.settings.bortleScale);
    const nightMode   = useAppStore(s => s.settings.nightMode);
    const camFov      = useAppStore(s => s.camFov);
    const observer    = useAppStore(s => s.observer);
    const timeMinute  = useAppStore(s => s.timeMinute);
    const setTargetedObject = useAppStore(s => s.setTargetedObject);
    const { raycaster } = useThree();

    const { profile } = useTerrain();

    const limitingMag = 7.0 - (bortleScale - 1) * 0.6;

    // Estado del tooltip hover — una sola instancia para toda la nube de puntos
    const [hovered, setHovered] = useState<{
        star: typeof STARS[0];
        pos: [number, number, number];
    } | null>(null);

    const [geometry, material, visibleStars, starPositions] = useMemo(() => {
        const filteredStars = STARS.filter(s => s.mag <= limitingMag);

        const pos         = new Float32Array(filteredStars.length * 3);
        const col         = new Float32Array(filteredStars.length * 3);
        const sz          = new Float32Array(filteredStars.length);
        const varAmpArr   = new Float32Array(filteredStars.length);
        const varPerArr   = new Float32Array(filteredStars.length);
        const varPhaArr   = new Float32Array(filteredStars.length);
        const distFactArr = new Float32Array(filteredStars.length);
        const positions3D: [number, number, number][] = [];

        filteredStars.forEach((star, i) => {
            const p = equatorialTo3D(star.ra, star.dec, RADIUS);
            pos[i * 3]     = p[0];
            pos[i * 3 + 1] = p[1];
            pos[i * 3 + 2] = p[2];
            positions3D.push(p);

            const color = new THREE.Color(star.color || '#ffffff');
            col[i * 3]     = color.r;
            col[i * 3 + 1] = color.g;
            col[i * 3 + 2] = color.b;

            const refMag   = -1.5;
            const brightness = Math.pow(2.512, refMag - star.mag);
            const normB    = Math.min(1.0, brightness);
            sz[i]          = 0.8 + Math.pow(normB, 0.4) * 7.0;
            distFactArr[i] = Math.min(1.0, Math.max(0.0, (star.mag + 1.5) / 7.5));
        });

        const geom = new THREE.BufferGeometry();
        geom.setAttribute('position',      new THREE.BufferAttribute(pos,         3));
        geom.setAttribute('color',         new THREE.BufferAttribute(col,         3));
        geom.setAttribute('size',          new THREE.BufferAttribute(sz,          1));
        geom.setAttribute('varAmp',        new THREE.BufferAttribute(varAmpArr,   1));
        geom.setAttribute('varPer',        new THREE.BufferAttribute(varPerArr,   1));
        geom.setAttribute('varPha',        new THREE.BufferAttribute(varPhaArr,   1));
        geom.setAttribute('distanceFactor', new THREE.BufferAttribute(distFactArr, 1));

        const mat = new THREE.ShaderMaterial({
            vertexShader:   starVertexShader,
            fragmentShader: starFragmentShader,
            uniforms: {
                uTime:      { value: 0 },
                uTimeSec:   { value: 0 },
                uNightMode: { value: false },
                uDayDim:    { value: 1 },
            },
            transparent: true,
            depthWrite:  false,
        });

        return [geom, mat, filteredStars, positions3D];
    }, [limitingMag]);

    useFrame((state) => {
        const mat     = material as THREE.ShaderMaterial;
        const elapsed = state.clock.elapsedTime;
        // eslint-disable-next-line react-hooks/immutability
        mat.uniforms.uTime.value      = elapsed;
        mat.uniforms.uTimeSec.value   = elapsed;
        mat.uniforms.uNightMode.value = nightMode;
        // Las estrellas con nombre son las más brillantes: conservan más presencia de día.
        mat.uniforms.uDayDim.value    = starDayDimming(sunHorRef.alt, 0.45);

        // Actualizar umbral de raycasting según FOV actual
        // eslint-disable-next-line react-hooks/immutability
        raycaster.params.Points = { threshold: getRaycastThreshold(camFov) };
    });

    const above = useMemo(() => visibleStars.map(star => {
        const { alt, az } = equToHor(star.ra, star.dec, observer.lat, observer.lon, timeMinute);
        return sightLine(alt, az, profile).clear;
    }), [visibleStars, observer, timeMinute, profile]);

    // ── Handlers de interacción directa sobre la nube de puntos ─────────────
    const handlePointerMove = (e: ThreeEvent<PointerEvent>) => {
        e.stopPropagation();
        if (tapRef.current) {
            const dx = e.nativeEvent.clientX - tapRef.current.x;
            const dy = e.nativeEvent.clientY - tapRef.current.y;
            if (Math.hypot(dx, dy) > 14) tapRef.current = null;
        }
        if (e.index === undefined || e.index >= visibleStars.length) return;
        const pos  = starPositions[e.index];
        if (!above[e.index] || GUIDE_POINT_PATTERN.test(visibleStars[e.index].name)) {
            setHovered(null);
            document.body.style.cursor = 'default';
            return;
        }
        const star = visibleStars[e.index];
        setHovered({ star, pos });
        document.body.style.cursor = 'pointer';
    };

    const handlePointerOut = () => {
        tapRef.current = null;
        setHovered(null);
        document.body.style.cursor = 'default';
    };

    const selectStar = (index: number) => {
        if (index < 0 || index >= visibleStars.length) return;
        if (!above[index] || GUIDE_POINT_PATTERN.test(visibleStars[index].name)) return;
        setTargetedObject(visibleStars[index]);
    };

    const handlePointerDown = (e: ThreeEvent<PointerEvent>) => {
        e.stopPropagation();
        if (e.index === undefined || e.index >= visibleStars.length) return;
        tapRef.current = {
            index: e.index,
            x: e.nativeEvent.clientX,
            y: e.nativeEvent.clientY,
            t: performance.now(),
        };
    };

    const handlePointerUp = (e: ThreeEvent<PointerEvent>) => {
        e.stopPropagation();
        const tap = tapRef.current;
        tapRef.current = null;
        if (!tap) return;

        const dx = e.nativeEvent.clientX - tap.x;
        const dy = e.nativeEvent.clientY - tap.y;
        const sameStar = e.index === undefined || e.index === tap.index;
        const quickTap = performance.now() - tap.t < 550;
        if (sameStar && quickTap && Math.hypot(dx, dy) <= 14) {
            selectStar(tap.index);
        }
    };

    const handleClick = (e: ThreeEvent<MouseEvent>) => {
        e.stopPropagation();
        if (e.index === undefined || e.index >= visibleStars.length) return;
        selectStar(e.index);
    };

    const tooltipColor = nightMode
        ? '#ff3333'
        : (hovered?.star.color ?? '#ffffff');

    return (
        <group renderOrder={1}>
            <points
                ref={pointsRef}
                geometry={geometry}
                material={material}
                renderOrder={1}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerOut={handlePointerOut}
                onClick={handleClick}
            />

            {/* Tooltip hover — un solo nodo HTML, sin meshes invisibles */}
            {hovered && (
                <Html
                    style={{ pointerEvents: 'none' }}
                    position={hovered.pos}
                    distanceFactor={120}
                    zIndexRange={[100, 0]}
                >
                    <div
                        className="bg-[#020814]/90 rounded px-2.5 py-1 text-[11px] font-mono font-bold
                                   whitespace-nowrap tracking-wide pointer-events-none
                                   -translate-x-1/2 -translate-y-7 border border-white/10"
                        style={{ color: tooltipColor }}
                    >
                        {hovered.star.name}
                        <div className="text-[9px] text-white/30 font-normal tracking-[0.5px]">
                            Mag {hovered.star.mag.toFixed(2)} · {hovered.star.constellation}
                        </div>
                    </div>
                </Html>
            )}

            <DynamicStarLabels visibleStars={visibleStars} starPositions={starPositions} above={above} />
        </group>
    );
}
