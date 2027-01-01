'use client';

import { useTrackPreview } from '@/components/panels/SkyTrack';
import { Canvas, useThree, useFrame } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import AtmosphericSky from '@/components/sky-map/AtmosphericSky';
import Stars from '@/components/sky-map/Stars';
import DeepSkyObjects from '@/components/sky-map/DeepSkyObjects';
import Constellations from '@/components/sky-map/Constellations';
import ConstellationLabels from '@/components/sky-map/ConstellationLabels';
import Planets from '@/components/sky-map/Planets';
import MilkyWaySkyDome from '@/components/sky-map/MilkyWaySkyDome';
import CelestialGrid from '@/components/sky-map/CelestialGrid';
import Ecliptic from '@/components/sky-map/Ecliptic';
import Horizon from '@/components/sky-map/Horizon';
import { clampSkyFov, wheelZoomFov, zoomCameraAt, orbitRotationSpeed } from '@/lib/astronomy/skyZoom';
import TargetPointer from '@/components/sky-map/TargetPointer';
import FOVOverlay from '@/components/sky-map/FOVOverlay';
import Compass from '@/components/panels/Compass';
import Satellites from '@/components/sky-map/Satellites';
import Meteors from '@/components/sky-map/Meteors';
import Comets from '@/components/sky-map/Comets';
import SimbadOverlay from '@/components/sky-map/SimbadOverlay';
import TelescopeEffect from '@/components/sky-map/TelescopeEffect';
import CameraNavigator from '@/components/sky-map/CameraNavigator';
import CameraBackground from '@/components/sky-map/CameraBackground';
import HipparcosStars from '@/components/sky-map/HipparcosStars';
import GaiaStars from '@/components/sky-map/GaiaStars';
import NGCObjects from '@/components/sky-map/NGCObjects';
import CinematicTour from '@/components/sky-map/CinematicTour';
import ConstellationArt from '@/components/sky-map/ConstellationArt';
import ConstellationBoundaries from '@/components/sky-map/ConstellationBoundaries';
import Asterisms from '@/components/sky-map/Asterisms';
import ErrorBoundary from '@/components/ErrorBoundary';
import { useAppStore } from '@/stores/useAppStore';
import * as THREE from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { getLST } from '@/lib/astronomy/time';
import { deviceOrientationRef } from '@/hooks/useDeviceOrientation';
import ISSPassPredictor from '@/components/sky-map/ISSPassPredictor';
import { cn } from '@/lib/utils';
import { Crosshair, Minus, Plus, RotateCcw } from 'lucide-react';
import { cameraHeadingRef, cameraRef, captureSkyCanvasRef, moonHorRef, sunHorRef } from '@/lib/skyRefs';
import { ocularExposureTarget } from '@/lib/astronomy/skyBrightness';
import { computeMagneticDeclination } from '@/lib/astronomy/magneticDeclination';
import { calibrateArToTarget } from '@/lib/astronomy/arCalibration';
import { useBootStore } from '@/stores/useBootStore';
import { describeTargetDirection, isPlausibleElevationCorrection, listArAlignmentTargets, type ArAlignmentTarget } from '@/lib/astronomy/arAlignmentTargets';
import * as Astronomy from 'astronomy-engine';

// Observador reutilizable — evita allocations en useFrame
const _sunObserver = new Astronomy.Observer(0, 0, 0);
const _lookDir = new THREE.Vector3();
let _lastSunUpdateMs = 0;

/**
 * Calcula la posición horizontal del Sol y la Luna máximo 1x/segundo,
 * actualiza sunHorRef / moonHorRef y posiciona el directionalLight en world-space.
 * Priority=-1 garantiza que corre antes que cualquier consumidor.
 */
function SunLight() {
    const lightRef = useRef<THREE.DirectionalLight>(null);

    useFrame(() => {
        const now = Date.now();
        if (now - _lastSunUpdateMs >= 1000) {
            const { time, observer } = useAppStore.getState();
            try {
                _sunObserver.latitude  = observer.lat;
                _sunObserver.longitude = observer.lon;
                const eq  = Astronomy.Equator(Astronomy.Body.Sun, time, _sunObserver, true, true);
                const hor = Astronomy.Horizon(time, _sunObserver, eq.ra, eq.dec, 'normal');
                sunHorRef.alt = hor.altitude;
                sunHorRef.az  = hor.azimuth;

                const moonEq = Astronomy.Equator(Astronomy.Body.Moon, time, _sunObserver, true, true);
                const moonHor = Astronomy.Horizon(time, _sunObserver, moonEq.ra, moonEq.dec, 'normal');
                moonHorRef.alt = moonHor.altitude;
                moonHorRef.az  = moonHor.azimuth;
                moonHorRef.illuminatedFraction = Astronomy.Illumination(Astronomy.Body.Moon, time).phase_fraction;

                _lastSunUpdateMs = now;
            } catch (err) {
                console.warn('[SkyCanvas] fallo calculando posicion del Sol/Luna:', err);
            }
        }

        if (lightRef.current) {
            const el = THREE.MathUtils.degToRad(sunHorRef.alt);
            const az = THREE.MathUtils.degToRad(sunHorRef.az);
            lightRef.current.position.set(
                Math.sin(az) * Math.cos(el) * 100,
                Math.sin(el) * 100,
                -Math.cos(az) * Math.cos(el) * 100
            );
        }
    }, -1); // priority -1 → corre antes que todos los demás useFrame

    return <directionalLight ref={lightRef} intensity={3.5} color="#ffffff" position={[100, 0, 0]} />;
}

function SubHorizonAlert() {
    const alert = useAppStore(s => s.subHorizonAlert);
    if (!alert) return null;
    return (
        <div className="pointer-events-none absolute bottom-24 left-1/2 -translate-x-1/2 z-50
                        rounded-xl border border-amber-400/30 bg-amber-950/80 px-4 py-2.5
                        text-[13px] font-semibold font-mono text-amber-200 backdrop-blur-sm
                        animate-fade-in shadow-lg">
            ⚠ {alert}
        </div>
    );
}

/**
 * Zoom por FOV — rueda de ratón + pinch táctil.
 *
 * El pinch se escucha en toda la superficie visual, no solo en el canvas.
 * Así no se pierde un dedo cuando comienza sobre una etiqueta HTML de drei.
 * TouchEvents conserva el conjunto de dedos durante todo el gesto en móvil.
 */
function FovZoom({
    trackingRef,
    manualFovRef,
    controlsRef,
}: {
    trackingRef: React.MutableRefObject<boolean>;
    manualFovRef: React.MutableRefObject<number | null>;
    controlsRef: React.MutableRefObject<OrbitControlsImpl | null>;
}) {
    const { camera, gl } = useThree();
    const camFov = useAppStore((state) => state.camFov);
    const setCamFov = useAppStore((state) => state.setCamFov);

    useEffect(() => {
        const cam = camera as THREE.PerspectiveCamera;
        cam.fov = camFov;
        cam.updateProjectionMatrix();
    }, [camera, camFov]);

    useEffect(() => {
        const canvas = gl.domElement;
        const viewport = canvas.closest<HTMLElement>('[data-sky-viewport]') ?? canvas;
        const cam = camera as THREE.PerspectiveCamera;

        const anchorNdc = new THREE.Vector2();
        const destinationNdc = new THREE.Vector2();
        const zoomAround = (clientX: number, clientY: number, nextFov: number, previousX = clientX, previousY = clientY) => {
            trackingRef.current = false;
            if (useAppStore.getState().targetedObject) useAppStore.getState().pauseTargetTracking();
            manualFovRef.current = nextFov;
            if (useAppStore.getState().followOrientation) {
                cam.fov = nextFov;
                cam.updateProjectionMatrix();
            } else {
                const rect = canvas.getBoundingClientRect();
                anchorNdc.set(
                    ((previousX - rect.left) / rect.width) * 2 - 1,
                    -((previousY - rect.top) / rect.height) * 2 + 1,
                );
                destinationNdc.set(
                    ((clientX - rect.left) / rect.width) * 2 - 1,
                    -((clientY - rect.top) / rect.height) * 2 + 1,
                );
                zoomCameraAt(cam, nextFov, anchorNdc, destinationNdc);
            }
            setCamFov(nextFov);
        };

        // ── Rueda de ratón ──────────────────────────────────────────────────
        const onWheel = (e: WheelEvent) => {
            if (e.target instanceof Element && e.target.closest('button, input, select, textarea, a')) return;
            e.preventDefault();
            zoomAround(e.clientX, e.clientY, wheelZoomFov(cam.fov, e.deltaY, e.deltaMode));
        };

        // ── Pinch táctil nativo en toda la bóveda ─────────────────────────
        let lastDist = 0;
        let pinchX = 0;
        let pinchY = 0;

        const updatePinchCenter = (touches: TouchList) => {
            const a = touches.item(0);
            const b = touches.item(1);
            if (!a || !b) return;
            pinchX = (a.clientX + b.clientX) / 2;
            pinchY = (a.clientY + b.clientY) / 2;
        };

        const touchDistance = (touches: TouchList) => {
            const a = touches.item(0);
            const b = touches.item(1);
            return a && b ? Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) : 0;
        };

        const onTouchStart = (e: TouchEvent) => {
            if (e.touches.length !== 2) {
                lastDist = 0;
                return;
            }
            e.preventDefault();
            lastDist = touchDistance(e.touches);
            updatePinchCenter(e.touches);
            // OrbitControls seguiría girando con el punto medio de los dos
            // dedos (salto brusco de encuadre): se pausa mientras dura el pinch.
            if (controlsRef.current) controlsRef.current.enabled = false;
        };

        const onTouchMove = (e: TouchEvent) => {
            if (e.touches.length !== 2) return;
            e.preventDefault();
            const dist = touchDistance(e.touches);
            const previousX = pinchX;
            const previousY = pinchY;
            updatePinchCenter(e.touches);
            if (lastDist <= 0 || dist <= 0) {
                lastDist = dist;
                return;
            }
            const nextFov = clampSkyFov(cam.fov * lastDist / dist);
            lastDist = dist;
            zoomAround(pinchX, pinchY, nextFov, previousX, previousY);
        };

        const onTouchEnd = (e: TouchEvent) => {
            if (e.touches.length < 2) lastDist = 0;
            // Se reactiva al levantar todos los dedos: si quedara uno, el giro
            // se reanudaría desde una posición antigua y daría otro salto.
            if (e.touches.length === 0 && controlsRef.current) controlsRef.current.enabled = true;
        };

        viewport.dataset.zoomReady = 'true';
        viewport.addEventListener('wheel', onWheel, { passive: false, capture: true });
        viewport.addEventListener('touchstart', onTouchStart, { passive: false, capture: true });
        viewport.addEventListener('touchmove', onTouchMove, { passive: false, capture: true });
        viewport.addEventListener('touchend', onTouchEnd, { capture: true });
        viewport.addEventListener('touchcancel', onTouchEnd, { capture: true });

        return () => {
            delete viewport.dataset.zoomReady;
            viewport.removeEventListener('wheel', onWheel, { capture: true });
            viewport.removeEventListener('touchstart', onTouchStart, { capture: true });
            viewport.removeEventListener('touchmove', onTouchMove, { capture: true });
            viewport.removeEventListener('touchend', onTouchEnd, { capture: true });
            viewport.removeEventListener('touchcancel', onTouchEnd, { capture: true });
        };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [camera, gl, setCamFov]); // trackingRef/manualFovRef/controlsRef son refs — estables por diseño

    return null;
}

/**
 * Habilita el clipping local del renderer para que el horizonte
 * funcione correctamente con planos de corte por material.
 */
function SetupRenderer() {
    const glRef = useRef<THREE.WebGLRenderer | null>(null);
    const { gl } = useThree();
    const viewMode = useAppStore(s => s.viewMode);

    useEffect(() => {
        glRef.current = gl;
        // eslint-disable-next-line react-hooks/immutability
        gl.localClippingEnabled = true;
        
        // Transparencia total en modo cámara, negro en modo bóveda
        if (viewMode === 'camera') {
            gl.setClearColor(0x000000, 0);
        } else {
            gl.setClearColor(0x000000, 1);
        }
        
        return () => {
            if (glRef.current) {
                glRef.current.localClippingEnabled = false;
            }
        };
    }, [gl, viewMode]);

    return null;
}

/**
 * Rota toda la esfera celeste (coordenadas ecuatoriales) al sistema
 * horizontal local del observador.
 *
 * Euler orden 'XYZ': aplica Ry(-LST) y después Rx(lat-90), que deja
 * el norte celeste a azimut 0° y altura igual a la latitud del observador.
 */
function CelestialGroup({ children }: { children: React.ReactNode }) {
    const groupRef = useRef<THREE.Group>(null);

    useFrame(() => {
        const group = groupRef.current;
        if (!group) return;
        if (group.rotation.order !== 'XYZ') group.rotation.order = 'XYZ';
        const { time, observer } = useAppStore.getState();
        const lst = getLST(time, observer.lon);
        group.rotation.x = THREE.MathUtils.degToRad(observer.lat - 90);
        group.rotation.y = THREE.MathUtils.degToRad(-lst);
    });

    return <group ref={groupRef}>{children}</group>;
}

/**
 * OrientationDriver — Mapea los sensores del dispositivo a la cámara celeste.
 *
 * FÓRMULA UNIFICADA (todos los modos de sujeción):
 *   beta=0   (plano, pantalla arriba) → el=90  (cénit)    ← tablet como atlas
 *   beta=45  (inclinado desde plano)  → el=45
 *   beta=90  (vertical)               → el=0   (horizonte)
 *   beta=135 (levantado hacia el cielo) → el=45            ← AR apuntando arriba
 *   beta=180 (boca abajo, cámara arriba) → el=90 (cénit)
 *   => targetEl = |beta - 90|
 *
 * Usa position + lookAt (compatible con Html/OrbitControls de drei).
 * El gimbal lock al cénit se resuelve ajustando camera.up según el azimut.
 */
function OrientationDriver() {
    const { camera } = useThree();
    const followOrientation = useAppStore((s) => s.followOrientation);

    const azRef = useRef(0);
    const elRef = useRef(0);
    const declinationRef = useRef(0);
    const lastObserverRef = useRef({ lat: Number.NaN, lon: Number.NaN, year: Number.NaN });

    useFrame(() => {
        if (!followOrientation) return;

        // Usar heading y elevation ya corregidos y suavizados del sensor
        const { heading, elevation } = deviceOrientationRef;
        const { observer, time, compassCalibrationOffset, arElevationCalibrationOffset } = useAppStore.getState();
        const year = time.getFullYear() + time.getMonth() / 12;
        const lastObserver = lastObserverRef.current;
        if (
            !Number.isFinite(lastObserver.lat)
            || Math.abs(observer.lat - lastObserver.lat) > 0.5
            || Math.abs(observer.lon - lastObserver.lon) > 0.5
            || Math.abs(year - lastObserver.year) > 0.5
        ) {
            declinationRef.current = computeMagneticDeclination(observer.lat, observer.lon, time);
            lastObserverRef.current = { lat: observer.lat, lon: observer.lon, year };
        }
        const trueHeading = heading
            + declinationRef.current
            + compassCalibrationOffset;

        const targetEl = THREE.MathUtils.clamp(elevation + arElevationCalibrationOffset, -20, 90);

        // Azimut wrap-around seguro
        const dAz = ((trueHeading - azRef.current) % 360 + 540) % 360 - 180;
        azRef.current = (azRef.current + dAz * 0.12 + 360) % 360;
        elRef.current += (targetEl - elRef.current) * 0.12;

        const el  = elRef.current;
        const az  = azRef.current;
        const elR = THREE.MathUtils.degToRad(el);
        const azR = THREE.MathUtils.degToRad(az);

        // La cámara está dentro de la esfera y mira al origen.
        // lookDir apunta hacia donde miramos; position es su inversa.
        const lx =  Math.cos(elR) * Math.sin(azR);
        const ly =  Math.sin(elR);
        const lz = -Math.cos(elR) * Math.cos(azR);
        camera.position.set(-lx * 0.01, -ly * 0.01, -lz * 0.01);

        // Evitar gimbal lock al apuntar al cénit (el > 75°):
        // usamos Norte proyectado como vector "arriba" de la cámara.
        if (el > 75) {
            camera.up.set(-Math.sin(azR), 0, Math.cos(azR));
        } else {
            camera.up.set(0, 1, 0);
        }

        camera.lookAt(0, 0, 0);
    });

    return null;
}

/**
 * Actualiza cameraRef y cameraHeadingRef en cada frame para que
 * componentes fuera del Canvas (Compass) puedan acceder a la cámara.
 */
// Va el último dentro del <Suspense>: solo se monta cuando las texturas y el
// resto de la escena han resuelto. Tras dos frames pintados avisa a la portada.
function SceneReady() {
    const markDone = useBootStore((state) => state.markDone);
    const framesRef = useRef(0);
    useFrame(() => {
        if (framesRef.current > 2) return;
        framesRef.current += 1;
        if (framesRef.current === 2) markDone('scene');
    });
    return null;
}

function CameraSync() {
    const { camera, raycaster } = useThree();
    useEffect(() => { cameraRef.current = camera; }, [camera]);
    useFrame(() => {
        _lookDir.copy(camera.position).negate().normalize();
        cameraHeadingRef.value = (Math.atan2(_lookDir.x, -_lookDir.z) * (180 / Math.PI) + 360) % 360;

        // Umbral único de raycast para todas las capas de estrellas (evita colisión entre módulos)
        const fov = (camera as THREE.PerspectiveCamera).fov ?? 60;
        const touchBoost = typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0 ? 1.35 : 1;
        // eslint-disable-next-line react-hooks/immutability -- R3F expone este parámetro mutable para configurar el raycast de Points.
        raycaster.params.Points = {
            threshold: THREE.MathUtils.clamp(THREE.MathUtils.mapLinear(fov, 80, 10, 3.6, 0.55), 0.55, 3.6) * touchBoost,
        };
    });
    return null;
}

function OcularAdaptation() {
    const { gl } = useThree();
    const exposureRef = useRef(1);

    useFrame((_, delta) => {
        const { settings, viewMode } = useAppStore.getState();
        const target = viewMode === 'camera'
            ? 1
            : ocularExposureTarget(
                sunHorRef.alt,
                moonHorRef.alt,
                moonHorRef.illuminatedFraction,
                settings.bortleScale,
            );
        // El ojo se contrae rápido ante luz y se adapta más despacio a oscuridad.
        const responseSeconds = target < exposureRef.current ? 1.8 : 11;
        exposureRef.current = THREE.MathUtils.damp(exposureRef.current, target, 1 / responseSeconds, delta);
        // eslint-disable-next-line react-hooks/immutability -- Three renderer exposure is an imperative frame property.
        gl.toneMappingExposure = exposureRef.current;
    });

    useEffect(() => () => {
        gl.toneMappingExposure = 1;
    }, [gl]);
    return null;
}



function CanvasCaptureBridge() {
    const { gl, scene, camera } = useThree();
    useEffect(() => {
        captureSkyCanvasRef.current = () => {
            try {
                gl.render(scene, camera);
                const dataUrl = gl.domElement.toDataURL('image/png');
                return dataUrl && dataUrl.startsWith('data:image/png;base64,') && dataUrl.length > 64
                    ? dataUrl
                    : null;
            } catch {
                return null;
            }
        };
        return () => {
            captureSkyCanvasRef.current = null;
        };
    }, [gl, scene, camera]);
    return null;
}

export default function SkyCanvas() {
    const preview = useTrackPreview();
    const selectedObject = useAppStore((state) => state.selectedObject);
    const targetedObject = useAppStore((state) => state.targetedObject);
    const followTarget = useAppStore((state) => state.settings.followTarget);
    const pauseTargetTracking = useAppStore((state) => state.pauseTargetTracking);
    const sidebarOpen = useAppStore((state) => state.sidebarOpen);
    const viewMode = useAppStore((state) => state.viewMode);
    const showGrid = useAppStore((state) => state.settings.showGrid);
    const showMilkyWay = useAppStore((state) => state.settings.showMilkyWay);
    const showEcliptic = useAppStore((state) => state.settings.showEcliptic);
    const showComets = useAppStore((state) => state.settings.showComets ?? true);
    const followOrientation = useAppStore((state) => state.followOrientation);
    const setTargetedObject = useAppStore((state) => state.setTargetedObject);
    const deviceQuality = useAppStore((state) => state.deviceQuality);
    const camFov = useAppStore((state) => state.camFov);
    const setCamFov = useAppStore((state) => state.setCamFov);
    const compassCalibrationOffset = useAppStore((state) => state.compassCalibrationOffset);
    const arElevationCalibrationOffset = useAppStore((state) => state.arElevationCalibrationOffset);
    const setCompassCalibrationOffset = useAppStore((state) => state.setCompassCalibrationOffset);
    const setArElevationCalibrationOffset = useAppStore((state) => state.setArElevationCalibrationOffset);
    const setArCalibrationUpdatedAt = useAppStore((state) => state.setArCalibrationUpdatedAt);
    const observer = useAppStore((state) => state.observer);
    const time = useAppStore((state) => state.time);
    // Astros candidatos para alinear; null = no se está alineando.
    const [arTargets, setArTargets] = useState<ArAlignmentTarget[] | null>(null);
    const [arTargetIndex, setArTargetIndex] = useState(0);
    const isArAligning = arTargets !== null;
    const arTarget = arTargets?.[arTargetIndex] ?? null;
    const [arAlignmentMessage, setArAlignmentMessage] = useState<string | null>(null);
    const [contextLost, setContextLost] = useState(false);
    const arOverlayReady = (viewMode !== 'camera' || followOrientation) && !isArAligning;

    // Cap DPR by quality tier to avoid rendering at 3× on flagship Android phones
    const maxDpr = deviceQuality === 'low' ? 1.0 : deviceQuality === 'medium' ? 1.5 : 2.0;

    // Create a ref for OrbitControls to sync it
    const controlsRef = useRef<OrbitControlsImpl | null>(null);
    const trackingRef = useRef(false);
    const manualFovRef = useRef<number | null>(null);

    const changeZoom = (delta: number) => {
        trackingRef.current = false;
        pauseTargetTracking();
        const next = clampSkyFov(camFov * Math.exp(delta / 30));
        manualFovRef.current = next;
        setCamFov(next);
    };

    const startArAlignment = useCallback(() => {
        // Hora real, no la simulada: se alinea contra el cielo que ve la cámara.
        const targets = listArAlignmentTargets(new Date(), observer.lat, observer.lon);
        if (targets.length === 0) {
            setArAlignmentMessage('Ahora no hay ningún astro brillante bien situado para alinear. Prueba más tarde.');
            window.setTimeout(() => setArAlignmentMessage(null), 4500);
            return;
        }
        setArAlignmentMessage(null);
        setArTargetIndex(0);
        setArTargets(targets);
    }, [observer.lat, observer.lon]);

    const alignCameraToTarget = useCallback(() => {
        if (!arTarget) return;
        if (!deviceOrientationRef.active) {
            setArAlignmentMessage('El sensor de orientación no está activo.');
            return;
        }
        // Se recalcula al confirmar: el astro se ha movido mientras el usuario apuntaba.
        const current = listArAlignmentTargets(new Date(), observer.lat, observer.lon)
            .find((target) => target.id === arTarget.id) ?? arTarget;

        const result = calibrateArToTarget({
            sensorHeading: deviceOrientationRef.heading,
            sensorElevation: deviceOrientationRef.elevation,
            magneticDeclination: computeMagneticDeclination(observer.lat, observer.lon, time),
            currentHeadingOffset: compassCalibrationOffset,
            currentElevationOffset: arElevationCalibrationOffset,
            targetAzimuth: current.azimuth,
            targetAltitude: current.altitude,
        });

        // La elevación sale de la gravedad y es fiable: un desvío grande
        // significa que en la retícula no estaba el astro pedido.
        if (!isPlausibleElevationCorrection(result.elevationCorrection)) {
            setArAlignmentMessage(`Eso no parece ${current.name}: está a ${Math.round(current.altitude)}° de altura. Vuelve a centrarlo.`);
            return;
        }

        setCompassCalibrationOffset(result.headingOffset);
        setArElevationCalibrationOffset(result.elevationOffset);
        setArCalibrationUpdatedAt(Date.now());
        setArTargets(null);
        setArAlignmentMessage(`Alineación con ${current.name} aplicada.`);
        window.setTimeout(() => setArAlignmentMessage(null), 3500);
    }, [
        arElevationCalibrationOffset,
        arTarget,
        compassCalibrationOffset,
        observer.lat,
        observer.lon,
        setArCalibrationUpdatedAt,
        setArElevationCalibrationOffset,
        setCompassCalibrationOffset,
        time,
    ]);

    return (
        <div data-sky-viewport className={cn(
            "w-full h-full relative overflow-hidden touch-none overscroll-none transition-colors duration-1000",
            viewMode === 'camera' ? "bg-transparent" : "bg-black"
        )}>
            {/* Fondo de Cámara para AR */}
            <CameraBackground />

            <ErrorBoundary
                label="SkyCanvas"
                fallback={
                    <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-black px-6 text-center text-white">
                        <p className="text-sm font-semibold">No se pudo iniciar el visor 3D del cielo.</p>
                        <p className="max-w-sm text-xs text-white/70">Comprueba que tu navegador permite aceleración gráfica WebGL y vuelve a intentarlo.</p>
                        <button
                            type="button"
                            onClick={() => window.location.reload()}
                            className="rounded-lg border border-cyan-300/40 bg-cyan-500/15 px-4 py-2 text-xs font-bold text-cyan-100 hover:bg-cyan-500/25"
                        >
                            Recargar atlas
                        </button>
                    </div>
                }
            >
            <Canvas
                frameloop={preview ? 'never' : 'always'}
                dpr={[1, maxDpr]}
                gl={{
                    antialias: true,
                    stencil: false,
                    powerPreference: 'high-performance',
                    alpha: true, // Permitir fondo transparente para ver la cámara
                    toneMapping: THREE.ACESFilmicToneMapping,
                    outputColorSpace: THREE.SRGBColorSpace,
                }}
                camera={{ position: [0, 0, 0.01], fov: 60, near: 0.05, far: 220 }}
                onCreated={({ gl }) => {
                    // Asegurar que el fondo del canvas sea transparente
                    gl.setClearColor(0x000000, 0);
                    const canvasEl = gl.domElement;
                    canvasEl.addEventListener('webglcontextlost', (event) => {
                        event.preventDefault();
                        setContextLost(true);
                    });
                    canvasEl.addEventListener('webglcontextrestored', () => {
                        setContextLost(false);
                    });
                }}
            >
                <FovZoom
                    trackingRef={trackingRef}
                    manualFovRef={manualFovRef}
                    controlsRef={controlsRef}
                />
                <Suspense fallback={null}>
                    <SetupRenderer />

                    {/* Iluminación para planetas y Luna */}
                    <ambientLight intensity={0.15} />
                    {/* SunLight: directional light que sigue la posición real del Sol */}
                    <SunLight />

                    {/* OrbitControls con amortiguación suave estilo planetario */}
                    <OrbitControls
                        ref={controlsRef}
                        enableDamping={true}
                        dampingFactor={0.08}
                        enableZoom={false}
                        enablePan={false}
                        enableRotate={!followOrientation}
                        rotateSpeed={orbitRotationSpeed(camFov)}
                        target={[0, 0, 0]}
                        onStart={() => {
                            trackingRef.current = false;
                            pauseTargetTracking();
                        }}
                    />
                    <OrientationDriver />

                    {/* Esfera atmosférica con scattering Rayleigh/Mie y posición real del Sol */}
                    <AtmosphericSky />

                    {/* Grupo rotado al sistema horizontal del observador */}
                    {arOverlayReady && <CelestialGroup>
                        {showMilkyWay && <ErrorBoundary label="MilkyWay"><MilkyWaySkyDome /></ErrorBoundary>}
                        {/* Catálogo Hipparcos — 14.211 estrellas hasta mag ~7, carga asíncrona */}
                        <ErrorBoundary label="HipparcosStars"><HipparcosStars /></ErrorBoundary>
                        {/* Gaia DR3 real, bajo demanda y solo al ampliar el campo. */}
                        <ErrorBoundary label="GaiaStars"><GaiaStars /></ErrorBoundary>
                        {/* Estrellas nombradas (882) con hitboxes e interacción — encima del catálogo */}
                        <ErrorBoundary label="Stars"><Stars /></ErrorBoundary>
                        {/* Catálogo NGC/IC — magnitudes V e identidades OpenNGC, puntos difusos, renderOrder=0 (debajo de DSOs nombrados) */}
                        <ErrorBoundary label="NGCObjects"><NGCObjects /></ErrorBoundary>
                        <ErrorBoundary label="DeepSkyObjects"><DeepSkyObjects /></ErrorBoundary>
                        <ErrorBoundary label="Constellations"><Constellations /></ErrorBoundary>
                        <ErrorBoundary label="ConstellationBoundaries"><ConstellationBoundaries /></ErrorBoundary>
                        <ErrorBoundary label="Asterisms"><Asterisms /></ErrorBoundary>
                        <ErrorBoundary label="ConstellationArt"><ConstellationArt /></ErrorBoundary>
                        <ErrorBoundary label="ConstellationLabels"><ConstellationLabels /></ErrorBoundary>
                        <ErrorBoundary label="Planets"><Planets /></ErrorBoundary>
                        {showGrid && <ErrorBoundary label="CelestialGrid"><CelestialGrid /></ErrorBoundary>}
                        {showEcliptic && <ErrorBoundary label="Ecliptic"><Ecliptic /></ErrorBoundary>}
                        <ErrorBoundary label="TargetPointer"><TargetPointer /></ErrorBoundary>
                        {/* Cometas con colas dinámicas (usan coordenadas ecuatoriales) */}
                        {showComets && <ErrorBoundary label="Comets"><Comets /></ErrorBoundary>}
                        {/* Lluvia de meteoros real: radiante en espacio ecuatorial (dentro de CelestialGroup) */}
                        <ErrorBoundary label="Meteors"><Meteors /></ErrorBoundary>
                        <ErrorBoundary label="SimbadOverlay"><SimbadOverlay /></ErrorBoundary>
                    </CelestialGroup>}

                    {/* Satélites en espacio mundo horizontal (Alt/Az), NO dentro del CelestialGroup */}
                    {arOverlayReady && <ErrorBoundary label="Satellites"><Satellites /></ErrorBoundary>}
                    {/* ISS: predicción de paso + arco de trayectoria */}
                    {arOverlayReady && <ErrorBoundary label="ISSPassPredictor"><ISSPassPredictor /></ErrorBoundary>}

                    <CameraNavigator
                        controlsRef={controlsRef}
                        trackingRef={trackingRef}
                        manualFovRef={manualFovRef}
                    />

                    {/* Horizonte en espacio mundo (plano horizontal fijo) */}
                    <ErrorBoundary label="Horizon"><Horizon /></ErrorBoundary>

                    <CinematicTour />
                    <OcularAdaptation />
                    <TelescopeEffect />

                    {/* FOVOverlay maneja su propio Html wrapper internamente */}
                    <FOVOverlay />
                    <CameraSync />
                    <CanvasCaptureBridge />
                    <SceneReady />
                </Suspense>
            </Canvas>
            </ErrorBoundary>

            {contextLost && (
                <div role="alert" className="fixed inset-0 z-[95] flex flex-col items-center justify-center gap-3 bg-black/90 px-6 text-center text-white backdrop-blur-sm">
                    <p className="text-sm font-semibold">Se perdió el contexto gráfico 3D (WebGL).</p>
                    <p className="max-w-sm text-xs text-white/70">El sistema ha pausado el renderizado para liberar memoria gráfica. Puedes esperar unos segundos o recargar.</p>
                    <button
                        type="button"
                        onClick={() => window.location.reload()}
                        className="rounded-lg border border-cyan-300/40 bg-cyan-500/15 px-4 py-2 text-xs font-bold text-cyan-100 hover:bg-cyan-500/25"
                    >
                        Recargar atlas
                    </button>
                </div>
            )}

            {viewMode === 'camera' && followOrientation && !isArAligning && (
                <button
                    type="button"
                    onClick={startArAlignment}
                    className="absolute left-1/2 top-4 z-[75] flex -translate-x-1/2 items-center gap-2 rounded-full border border-cyan-300/45 bg-[#06101d]/90 px-4 py-2 text-[11px] font-bold tracking-[0.12em] text-cyan-100 shadow-xl backdrop-blur-md"
                >
                    <Crosshair className="h-4 w-4" />
                    ALINEAR CON UN ASTRO
                </button>
            )}

            {viewMode === 'camera' && followOrientation && arTarget && arTargets && (
                <div className="absolute inset-0 z-[80]">
                    <div className="pointer-events-none absolute left-1/2 top-1/2 h-20 w-20 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-cyan-200 shadow-[0_0_24px_rgba(103,232,249,0.65)]">
                        <span className="absolute left-1/2 top-1/2 h-px w-28 -translate-x-1/2 bg-cyan-100/80" />
                        <span className="absolute left-1/2 top-1/2 h-28 w-px -translate-y-1/2 bg-cyan-100/80" />
                    </div>
                    <div className="absolute bottom-28 left-1/2 flex w-[min(92vw,360px)] -translate-x-1/2 flex-col gap-3 rounded-2xl border border-cyan-300/35 bg-[#050b16]/94 p-4 text-center shadow-2xl backdrop-blur-md">
                        <p className="text-sm font-bold text-white">Centra {arTarget.name} en la retícula</p>
                        <p className="font-mono text-[11px] text-cyan-100/85">Búscalo al {describeTargetDirection(arTarget)}</p>
                        <p className="text-[11px] leading-relaxed text-white/65">No centres el marcador del mapa. Apunta la cámara directamente al astro real que ves en el cielo.</p>
                        {arTargets.length > 1 && (
                            <button
                                type="button"
                                onClick={() => setArTargetIndex((index) => (index + 1) % arTargets.length)}
                                className="rounded-lg border border-white/15 px-3 py-2 text-[11px] font-semibold text-white/80"
                            >
                                NO LO VEO · USAR {arTargets[(arTargetIndex + 1) % arTargets.length].name.toUpperCase()}
                            </button>
                        )}
                        <div className="grid grid-cols-2 gap-2">
                            <button type="button" onClick={() => setArTargets(null)} className="rounded-lg border border-white/15 px-3 py-2 text-[11px] font-semibold text-white/70">CANCELAR</button>
                            <button type="button" onClick={alignCameraToTarget} className="rounded-lg border border-cyan-300/45 bg-cyan-400/20 px-3 py-2 text-[11px] font-bold text-cyan-50">YA ESTÁ CENTRADO</button>
                        </div>
                    </div>
                </div>
            )}

            {viewMode === 'camera' && arAlignmentMessage && (
                <div className="pointer-events-none absolute left-1/2 top-16 z-[85] -translate-x-1/2 rounded-xl border border-cyan-300/35 bg-[#050b16]/92 px-4 py-2 text-center text-[11px] font-semibold text-cyan-50 shadow-xl backdrop-blur-md">
                    {arAlignmentMessage}
                </div>
            )}

            {viewMode === 'camera' && !followOrientation && (
                <div className="pointer-events-none absolute inset-0 z-[45] flex items-center justify-center">
                    <div className="flex flex-col items-center gap-3 rounded-2xl border border-cyan-300/25 bg-[#050b16]/82 px-5 py-4 text-center shadow-2xl backdrop-blur-md">
                        <div className="h-12 w-12 rounded-full border border-cyan-300/55 before:absolute" aria-hidden="true" />
                        <p className="max-w-[250px] text-[11px] font-semibold leading-relaxed tracking-wide text-cyan-50/90">
                            Activa y calibra el seguimiento AR para alinear Luna, planetas y estrellas con la cámara.
                        </p>
                    </div>
                </div>
            )}

            <div
                className={cn(
                    'absolute right-3 top-1/2 z-[70] flex -translate-y-1/2 flex-col items-center overflow-hidden rounded-xl border border-white/10 bg-[#050a16]/90 text-white/70 shadow-lg backdrop-blur-md',
                    sidebarOpen ? 'md:right-[352px]' : 'md:right-16',
                )}
                aria-label="Controles de zoom"
                data-fov={camFov.toFixed(2)}
            >
                {selectedObject && !targetedObject && followTarget && !followOrientation && (
                    <button type="button" onClick={() => setTargetedObject(selectedObject)} title="Volver a centrar" aria-label="Volver a centrar" className="flex h-11 w-11 items-center justify-center border-b border-white/10 text-cyan-200 hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
                        <Crosshair className="h-4 w-4" />
                    </button>
                )}
                <button type="button" onClick={() => changeZoom(5)} title="Alejar" aria-label="Alejar" className="flex h-11 w-11 items-center justify-center hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"><Minus className="h-4 w-4" /></button>
                <button type="button" onClick={() => { manualFovRef.current = 60; setCamFov(60); }} title="Restablecer zoom" aria-label="Restablecer zoom" className="flex h-11 w-11 items-center justify-center border-y border-white/10 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"><RotateCcw className="h-3.5 w-3.5" /></button>
                <button type="button" onClick={() => changeZoom(-5)} title="Acercar" aria-label="Acercar" className="flex h-11 w-11 items-center justify-center hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"><Plus className="h-4 w-4" /></button>
            </div>

            {/* Brújula y botón AR — fuera del Canvas para evitar transforms de drei/Html */}
            <Compass />

            {/* Alerta objeto bajo el horizonte */}
            <SubHorizonAlert />
        </div>
    );
}
