'use client';

import { useMemo, useRef, useState, useEffect } from 'react';
import type { CSSProperties } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { useStore } from 'zustand';
import { mergeLiveData, resolveTrackedBody, trackedComets } from '@/lib/astronomy/trackedBody';
import { equatorialTo3D } from '@/lib/astronomy/transforms';
import { useAppStore } from '@/stores/useAppStore';
import * as Astronomy from 'astronomy-engine';
import { Html } from '@react-three/drei';
import { getSessionSeed } from '@/lib/sessionSeed';

const cometVertexShader = `
    attribute vec3 color;
    attribute float pSize;
    varying vec3 vColor;
    varying float vAlpha;
    uniform float uTime;
    uniform float uPixelRatio;

    void main() {
        vColor = color;
        float flicker = 0.78 + 0.22 * sin(uTime * 2.4 + position.z * 3.0 + position.x * 8.0);
        vAlpha = flicker * clamp(1.0 - length(position.xy) / 4.0, 0.15, 1.0);
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = clamp(pSize * uPixelRatio * (90.0 / max(1.0, -mvPosition.z)), 1.5 * uPixelRatio, 18.0 * uPixelRatio);
        gl_Position = projectionMatrix * mvPosition;
    }
`;

const cometFragmentShader = `
    varying vec3 vColor;
    varying float vAlpha;

    void main() {
        float r = distance(gl_PointCoord, vec2(0.5));
        if (r > 0.5) discard;
        float soft = exp(-r * r * 14.0);
        gl_FragColor = vec4(vColor, soft * vAlpha * 0.55);
    }
`;

/** LCG determinista — evita Math.random en useMemo (react-hooks/purity) */
function makeLCG(seed: number) {
    let s = seed >>> 0;
    return () => { s = (Math.imul(1664525, s) + 1013904223) >>> 0; return s / 0x100000000; };
}

/** Partículas puras de cola (sin duplicar núcleo/coma) */
function CometTail({ color, tailLength }: { color: string; tailLength: number }) {
    const tailRef = useRef<THREE.Points>(null);
    const { gl } = useThree();
    const [sessionSeed] = useState(() => getSessionSeed());

    const { geometry, material } = useMemo(() => {
        const particleCount = 420;
        const positions = new Float32Array(particleCount * 3);
        const colors = new Float32Array(particleCount * 3);
        const sizes = new Float32Array(particleCount);

        const tailColor = new THREE.Color(color);
        const rng = makeLCG(((tailColor.r * 0xffff) ^ (tailColor.b * 0xabcd) ^ sessionSeed) >>> 0);

        for (let i = 0; i < particleCount; i++) {
            const t = i / particleCount;
            const spread = 0.25 + t * 2.2;
            positions[i * 3] = (rng() - 0.5) * spread;
            positions[i * 3 + 1] = (rng() - 0.5) * spread;
            // Cola hacia -Z (orientada desde el Sol hacia afuera en CometItem)
            positions[i * 3 + 2] = -t * tailLength * 0.55;

            colors[i * 3] = THREE.MathUtils.lerp(1.0, tailColor.r, t);
            colors[i * 3 + 1] = THREE.MathUtils.lerp(1.0, tailColor.g, t);
            colors[i * 3 + 2] = THREE.MathUtils.lerp(1.0, tailColor.b, t);
            sizes[i] = THREE.MathUtils.lerp(4.2, 1.8, t) * (0.75 + rng() * 0.5);
        }

        const geom = new THREE.BufferGeometry();
        geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
        geom.setAttribute('pSize', new THREE.BufferAttribute(sizes, 1));

        const mat = new THREE.ShaderMaterial({
            vertexShader: cometVertexShader,
            fragmentShader: cometFragmentShader,
            transparent: true,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
            uniforms: {
                uTime: { value: 0 },
                uPixelRatio: { value: 1 },
            },
        });

        return { geometry: geom, material: mat };
    }, [color, tailLength, sessionSeed]);

    useEffect(() => () => {
        geometry.dispose();
        material.dispose();
    }, [geometry, material]);

    useFrame((state) => {
        if (!tailRef.current) return;
        const mat = tailRef.current.material as THREE.ShaderMaterial;
        mat.uniforms.uTime.value = state.clock.elapsedTime;
        mat.uniforms.uPixelRatio.value = Math.min(2, gl.getPixelRatio());
    });

    return <points ref={tailRef} geometry={geometry} material={material} />;
}

interface CometData {
    id: string;
    name: string;
    designation: string;
    ra: number;
    dec: number;
    pos: [number, number, number];
    sunPos: [number, number, number];
    magnitude: number;
    visible: boolean;
    tailAngle: number;
    description: string;
    color: string;
}

const _cometVec = new THREE.Vector3();
const _sunVec = new THREE.Vector3();
const _antiSolar = new THREE.Vector3();
const _tangentAntiSolar = new THREE.Vector3();
const _dustAxis = new THREE.Vector3();
const _dustQ = new THREE.Quaternion();
const _Z = new THREE.Vector3(0, 0, -1);

function CometItem({ comet }: { comet: CometData }) {
    const [hovered, setHovered] = useState(false);
    const setTargetedObject = useAppStore((state) => state.setTargetedObject);
    const nightMode = useAppStore((state) => state.settings.nightMode);
    const ionTailRef = useRef<THREE.Group>(null);
    const dustTailRef = useRef<THREE.Group>(null);

    const displayColor = nightMode ? '#ff4444' : '#4ade80';
    const dustColor = nightMode ? '#cc2222' : '#d8ffe8';

    // Proyecta el vector anti-solar al plano tangente local de la esfera celeste
    useEffect(() => {
        _cometVec.set(...comet.pos).normalize();
        _sunVec.set(...comet.sunPos).normalize();
        _antiSolar.subVectors(_cometVec, _sunVec);
        // Componente tangente al cielo local (evita que la cola apunte hacia adentro/afuera radialmente)
        const radial = _antiSolar.dot(_cometVec);
        _tangentAntiSolar.copy(_antiSolar).addScaledVector(_cometVec, -radial);
        if (_tangentAntiSolar.lengthSq() < 1e-6) {
            _tangentAntiSolar.set(0, 1, 0).cross(_cometVec);
        }
        _tangentAntiSolar.normalize();

        if (ionTailRef.current) {
            ionTailRef.current.quaternion.setFromUnitVectors(_Z, _tangentAntiSolar);
        }
        if (dustTailRef.current && ionTailRef.current) {
            _dustAxis.copy(_cometVec);
            _dustQ.setFromAxisAngle(_dustAxis, -0.26); // ~15° en el plano celeste
            dustTailRef.current.quaternion.copy(ionTailRef.current.quaternion).premultiply(_dustQ);
        }
    }, [comet.pos, comet.sunPos]);

    return (
        <group position={comet.pos}>
            {/* Hitbox invisible */}
            <mesh
                onClick={(e) => {
                    e.stopPropagation();
                    const { time, observer } = useAppStore.getState();
                    const object = resolveTrackedBody(comet.name, time, observer, []);
                    if (object) setTargetedObject(object);
                }}
                onPointerOver={() => { setHovered(true); document.body.style.cursor = 'pointer'; }}
                onPointerOut={() => { setHovered(false); document.body.style.cursor = 'default'; }}
            >
                <sphereGeometry args={[2.0, 8, 8]} />
                <meshBasicMaterial transparent opacity={0} depthWrite={false} />
            </mesh>

            {/* Núcleo y coma únicos (antes se duplicaban en ambas colas) */}
            <mesh>
                <sphereGeometry args={[0.2, 16, 16]} />
                <meshBasicMaterial color={nightMode ? '#ff6666' : '#ffffff'} />
            </mesh>
            <mesh>
                <sphereGeometry args={[0.56, 16, 16]} />
                <meshBasicMaterial
                    color={displayColor}
                    transparent
                    opacity={0.32}
                    depthWrite={false}
                    blending={THREE.AdditiveBlending}
                />
            </mesh>

            {/* Cola iónica: recta y anti-solar */}
            <group ref={ionTailRef}>
                <CometTail color={displayColor} tailLength={comet.tailAngle * 1.25} />
            </group>

            {/* Cola de polvo: más corta y ligeramente retrasada */}
            <group ref={dustTailRef}>
                <CometTail color={dustColor} tailLength={comet.tailAngle * 0.72} />
            </group>

            {hovered && (
                <Html distanceFactor={15} zIndexRange={[100, 0]}>
                    <div
                        className="accent-label pointer-events-none whitespace-nowrap -translate-y-7 rounded-lg border-2 bg-black/80 px-3 py-1.5 text-[14px] font-black font-mono transition-all"
                        style={{
                            '--accent-color': displayColor,
                            '--accent-border': `${displayColor}aa`,
                            color: displayColor,
                            textShadow: `0 0 10px ${displayColor}`,
                        } as CSSProperties}
                    >
                        ☄️ {comet.name}
                        <div className="mt-1 text-[11px] opacity-80">
                            Mag {comet.magnitude.toFixed(1)} · {comet.visible ? 'Brillo estimado' : 'Débil · posición estimada'}
                        </div>
                    </div>
                </Html>
            )}
        </group>
    );
}

export default function Comets() {
    const COMET_RADIUS = 92;
    const time = useAppStore((state) => state.timeMinute);
    const observer = useAppStore((state) => state.observer);
    const liveComets = useStore(trackedComets);
    const selected = useAppStore(s => s.selectedObject?.kind === 'planet' && s.selectedObject.symbol === '☄️'
        ? s.selectedObject.name : undefined);

    useEffect(() => {
        const ctrl = new AbortController();
        fetch('/api/comets', { signal: ctrl.signal })
            .then(r => r.ok ? r.json() : null)
            .then(data => {
                if (!ctrl.signal.aborted && data?.ok && Array.isArray(data.comets) && data.comets.length) {
                    trackedComets.setState(mergeLiveData(data.comets), true);
                }
            })
            .catch((err) => {
                if (err instanceof Error && err.name === 'AbortError') return;
            });
        return () => ctrl.abort();
    }, []);

    const cometData = useMemo(() => {
        let sunPos: [number, number, number] = [0, COMET_RADIUS, 0];
        try {
            const bs = new Astronomy.Observer(observer.lat, observer.lon, 0);
            const sunEq = Astronomy.Equator(Astronomy.Body.Sun, time, bs, true, true);
            sunPos = equatorialTo3D(sunEq.ra * 15, sunEq.dec, COMET_RADIUS) as [number, number, number];
        } catch (err) {
            console.warn('[Comets] fallo calculando posicion del Sol:', err);
        }

        return liveComets
            .filter(c => c.active || c.name === selected)
            .flatMap(comet => {
                const object = resolveTrackedBody(comet.name, time, observer, []);
                if (!object || (object.mag >= 6.5 && comet.name !== selected)) return [];
                return [{
                    ...comet,
                    ra: object.ra,
                    dec: object.dec,
                    pos: equatorialTo3D(object.ra, object.dec, COMET_RADIUS) as [number, number, number],
                    sunPos,
                    magnitude: object.mag,
                    visible: object.mag < 6.5,
                    tailAngle: comet.tailLength,
                }];
            })
            .sort((a, b) => Number(b.name === selected) - Number(a.name === selected) || a.magnitude - b.magnitude)
            .slice(0, 6);
    }, [liveComets, time, observer, selected]);

    return (
        <group>
            {cometData.map((comet) => (
                <CometItem key={comet.id} comet={comet} />
            ))}
        </group>
    );
}
