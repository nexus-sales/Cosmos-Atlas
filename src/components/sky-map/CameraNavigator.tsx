'use client';

import { useThree, useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import { useStore } from 'zustand';
import * as Astronomy from 'astronomy-engine';
import { trackedComets, trackedEquatorial } from '@/lib/astronomy/trackedBody';
import { SOLAR_SYSTEM_EPHEMERIS } from '@/lib/solarSystem';
import * as THREE from 'three';
import { useAppStore } from '@/stores/useAppStore';
import { terrainHorizonRef } from '@/lib/skyRefs';
import { sightLine } from '@/lib/astronomy/horizonProfile';
import { getLST } from '@/lib/astronomy/time';
import { equatorialTo3D, equToHor } from '@/lib/astronomy/transforms';
import { targetSkyFov } from '@/lib/astronomy/skyZoom';
import type { Star, DSO, Planet } from '@/types/celestial';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';

interface CameraNavigatorProps {
    controlsRef: React.MutableRefObject<OrbitControlsImpl | null>;
    trackingRef: React.MutableRefObject<boolean>;
    manualFovRef: React.MutableRefObject<number | null>;
}

export default function CameraNavigator({
    controlsRef,
    trackingRef,
    manualFovRef,
}: CameraNavigatorProps) {
    const { camera } = useThree();
    const targetedObject = useAppStore((s) => s.targetedObject);
    const movingName = targetedObject?.kind === 'planet' ? targetedObject.name : undefined;
    const minute = useAppStore(s => movingName ? s.timeMinute : null);
    const location = useAppStore(s => movingName ? s.observer : null);
    const comets = useStore(trackedComets, list => movingName && !Object.hasOwn(SOLAR_SYSTEM_EPHEMERIS, movingName) ? list : null);
    // Actualizar la posición sin volver a iniciar el vuelo o descartar el zoom manual.
    // Los satélites y centros de constelación conservan las coordenadas recibidas.
    const equatorial = useMemo(() => {
        if (!movingName || !minute || !location) return null;
        if (!comets && !Object.hasOwn(SOLAR_SYSTEM_EPHEMERIS, movingName)) return null;
        return trackedEquatorial(movingName, minute, location);
    }, [movingName, minute, location, comets]);
    const centerOnce = useAppStore(s => s.centerOnce);
    const followTarget = useAppStore((s) => s.settings.followTarget);
    const setCamFov = useAppStore((state) => state.setCamFov);
    const setIsFlying = useAppStore((state) => state.setIsFlying);
    const setWarpFactor = useAppStore((state) => state.setWarpFactor);
    const setSubHorizonAlert = useAppStore((state) => state.setSubHorizonAlert);

    const isFlying = useRef(false);
    const prevTarget = useRef<Star | DSO | Planet | null>(null);
    const targetFov = useRef(60);
    const targetCamPosRef = useRef<THREE.Vector3 | null>(null);

    // Bézier arc state
    const bezierP0 = useRef(new THREE.Vector3()); // start direction (unit)
    const bezierP1 = useRef(new THREE.Vector3()); // end direction (unit)
    const bezierPc = useRef(new THREE.Vector3()); // control point (lifted midpoint)
    const bezierT  = useRef(0);                   // progress [0, 1]
    const warpEnabled = useRef(false);
    const bezierDur = useRef(3.5);                // flight duration in seconds

    /** Quadratic Bézier between unit vectors using slerp pairs */
    function bezierSlerp(t: number): THREE.Vector3 {
        const eased = t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t; // ease-in-out
        const q0 = new THREE.Vector3().copy(bezierP0.current).lerp(bezierPc.current, eased).normalize();
        const q1 = new THREE.Vector3().copy(bezierPc.current).lerp(bezierP1.current, eased).normalize();
        return q0.lerp(q1, eased).normalize();
    }

    useFrame((_, delta) => {
        if ((!followTarget && !centerOnce) || !targetedObject) {
            if (isFlying.current) {
                setIsFlying(false);
                setWarpFactor(0);
            }
            trackingRef.current = false;
            isFlying.current = false;
            prevTarget.current = null;
            return;
        }

        const { ra, dec } = equatorial ?? targetedObject;
        if (targetedObject !== prevTarget.current) {
            isFlying.current = true;
            trackingRef.current = true;
            const { time, observer } = useAppStore.getState();

            // Comprobar si el objeto está bajo el horizonte y avisar al usuario
            const position = equatorial && movingName && Object.hasOwn(SOLAR_SYSTEM_EPHEMERIS, movingName)
                ? Astronomy.Horizon(time, new Astronomy.Observer(observer.lat, observer.lon, 0), ra / 15, dec, 'normal')
                : null;
            const { alt, az } = position ? { alt: position.altitude, az: position.azimuth }
                : equToHor(ra, dec, observer.lat, observer.lon, time);
            const sight = sightLine(alt, az, terrainHorizonRef.current);
            if (!sight.clear) {
                setSubHorizonAlert([targetedObject.name, sight.label, alt.toFixed(1) + '°'].join(' · '));
                // Auto-limpiar el aviso tras 6 segundos
                setTimeout(() => setSubHorizonAlert(null), 6000);
            } else {
                setSubHorizonAlert(null);
            }
            const lst = getLST(time, observer.lon);
            const euler = new THREE.Euler(
                THREE.MathUtils.degToRad(observer.lat - 90),
                THREE.MathUtils.degToRad(-lst),
                0,
                'XYZ',
            );
            const rotMatrix = new THREE.Matrix4().makeRotationFromEuler(euler);
            const [ex, ey, ez] = equatorialTo3D(ra, dec, 1);
            const targetWorldDir = new THREE.Vector3(ex, ey, ez).applyMatrix4(rotMatrix).normalize();
            targetCamPosRef.current = targetWorldDir.clone().negate().multiplyScalar(0.01);

            // Setup Bézier arc
            bezierP0.current.copy(camera.position).normalize();
            bezierP1.current.copy(targetWorldDir).negate();
            // Control point: midpoint lifted toward zenith (+Y)
            const mid = bezierP0.current.clone().add(bezierP1.current).normalize();
            const angle = Math.acos(THREE.MathUtils.clamp(bezierP0.current.dot(bezierP1.current), -1, 1));
            const lift = new THREE.Vector3(0, 1, 0).multiplyScalar(Math.sin(angle / 2) * 0.4);
            bezierPc.current.copy(mid).add(lift).normalize();
            bezierT.current = 0;
            // Shorter flight if already close
            bezierDur.current = THREE.MathUtils.clamp(0.6 + angle * 0.8, 0.6, 3.2);
            warpEnabled.current = bezierDur.current >= 1.5;

            targetFov.current = targetSkyFov(targetedObject);

            // Nuevo objetivo -> el zoom manual del vuelo anterior ya no aplica,
            // empezamos con el encuadre por defecto de este objeto.
            manualFovRef.current = null;

            prevTarget.current = targetedObject;
        }

        if (!trackingRef.current) {
            isFlying.current = false;
            prevTarget.current = targetedObject;
            return;
        }

        if (!targetedObject || !targetCamPosRef.current) return;

        // FOV Transition — el zoom manual del usuario (manualFovRef) se
        // mantiene indefinidamente mientras siga en el mismo objetivo; solo
        // se descarta al fijar un objetivo nuevo (arriba) o al abandonar el
        // seguimiento (trackingRef pasa a false). Antes expiraba solo con
        // un temporizador de 1s, lo que hacia que la camara "saltara" de
        // vuelta al encuadre original en cualquier pausa natural entre
        // gestos de zoom.
        const cam = camera as THREE.PerspectiveCamera;
        const desiredFov = manualFovRef.current ?? targetFov.current;

        // Bézier arc flight or tracking snap
        if (isFlying.current) {
            bezierT.current = Math.min(1, bezierT.current + delta / bezierDur.current);
            const arcDir = bezierSlerp(bezierT.current);
            camera.position.copy(arcDir).multiplyScalar(0.01);

            // Warp Effect: Aumentar FOV drásticamente en el centro del viaje
            const wf = warpEnabled.current && manualFovRef.current === null ? Math.sin(bezierT.current * Math.PI) : 0;
            setWarpFactor(wf);
            setIsFlying(true);
            
            if (manualFovRef.current === null) {
                cam.fov = THREE.MathUtils.damp(cam.fov, desiredFov + wf * 45, 9.75, delta);
                cam.updateProjectionMatrix();
                setCamFov(cam.fov);
            }

            if (bezierT.current >= 1) {
                if (centerOnce && !followTarget) useAppStore.getState().pauseTargetTracking();
                isFlying.current = false;
                setIsFlying(false);
                setWarpFactor(0);
            }
        } else {
            // Normal FOV lerp
            if (manualFovRef.current === null && Math.abs(cam.fov - desiredFov) > 0.1) {
                cam.fov = THREE.MathUtils.damp(cam.fov, desiredFov, 3, delta);
                cam.updateProjectionMatrix();
                setCamFov(cam.fov);
            }

            // Usar el mismo instante que el mapa en este fotograma.
            const { time, observer } = useAppStore.getState();
            const lst = getLST(time, observer.lon);
            const euler = new THREE.Euler(
                THREE.MathUtils.degToRad(observer.lat - 90),
                THREE.MathUtils.degToRad(-lst), 0, 'XYZ',
            );
            const rotMatrix = new THREE.Matrix4().makeRotationFromEuler(euler);
            const [ex, ey, ez] = equatorialTo3D(ra, dec, 1);
            const dir = new THREE.Vector3(ex, ey, ez).applyMatrix4(rotMatrix).normalize();
            targetCamPosRef.current.copy(dir).negate().multiplyScalar(0.01);
            camera.position.copy(targetCamPosRef.current);
        }

        camera.lookAt(0, 0, 0);

        // Sync OrbitControls
        if (controlsRef?.current) {
            controlsRef.current.update();
        }
    });

    return null;
}
