'use client';

import { useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import { useAppStore } from '@/stores/useAppStore';
import * as THREE from 'three';

/**
 * Overlay de encuadre fotográfico (FOV del sensor).
 * Usa proyección tangente exacta y actualiza el tamaño por ref en useFrame
 * para reaccionar al zoom sin provocar re-renders en React.
 */
export default function FOVOverlay() {
    const { camera, size } = useThree();
    const settings = useAppStore((state) => state.settings);
    const viewMode = useAppStore((state) => state.viewMode);
    const { showFOV, focalLength, sensorWidth, sensorHeight, nightMode } = settings;

    const boxRef = useRef<HTMLDivElement>(null);
    const labelRef = useRef<HTMLDivElement>(null);

    const fovXDeg = 2 * Math.atan(sensorWidth / (2 * focalLength)) * (180 / Math.PI);
    const fovYDeg = 2 * Math.atan(sensorHeight / (2 * focalLength)) * (180 / Math.PI);
    const tanHalfFovX = sensorWidth / (2 * focalLength);
    const tanHalfFovY = sensorHeight / (2 * focalLength);

    useFrame(() => {
        if (!showFOV || viewMode === 'camera' || !boxRef.current) return;
        const cam = camera as THREE.PerspectiveCamera;
        const tanHalfCamY = Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2);
        const tanHalfCamX = tanHalfCamY * (cam.aspect || size.width / Math.max(1, size.height));
        if (tanHalfCamY <= 0 || tanHalfCamX <= 0) return;

        // Proyección perspectiva exacta: tan(sensor/2) / tan(cam/2)
        const rectWidth = (tanHalfFovX / tanHalfCamX) * size.width;
        const rectHeight = (tanHalfFovY / tanHalfCamY) * size.height;

        boxRef.current.style.width = `${rectWidth}px`;
        boxRef.current.style.height = `${rectHeight}px`;
        if (labelRef.current) {
            labelRef.current.textContent = `FOV: ${fovXDeg.toFixed(2)}° x ${fovYDeg.toFixed(2)}° | ${focalLength}mm`;
        }
    });

    // FOV overlay is meaningless in AR camera mode — hide it
    if (!showFOV || viewMode === 'camera') return null;

    const borderColor = nightMode ? 'border-red-400/60' : 'border-blue-400/50';
    const cornerColor = nightMode ? 'border-red-400' : 'border-blue-400';
    const labelColor = nightMode ? 'text-red-400' : 'text-blue-400';

    return (
        <Html fullscreen className="pointer-events-none">
            <div className="absolute inset-0 pointer-events-none flex items-center justify-center z-20 mix-blend-screen">
                <div
                    ref={boxRef}
                    className={`border ${borderColor} relative shadow-[0_0_20px_rgba(59,130,246,0.1)]`}
                    style={{ width: 0, height: 0 }}
                >
                    <div className={`absolute -top-1 -left-1 w-3 h-3 border-t-2 border-l-2 ${cornerColor}`} />
                    <div className={`absolute -top-1 -right-1 w-3 h-3 border-t-2 border-r-2 ${cornerColor}`} />
                    <div className={`absolute -bottom-1 -left-1 w-3 h-3 border-b-2 border-l-2 ${cornerColor}`} />
                    <div className={`absolute -bottom-1 -right-1 w-3 h-3 border-b-2 border-r-2 ${cornerColor}`} />

                    <div className={`absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-1.5 h-1.5 border ${borderColor} rounded-full`} />

                    <div
                        ref={labelRef}
                        className={`absolute -bottom-6 left-0 right-0 text-center text-[9px] ${labelColor} font-mono tracking-widest uppercase whitespace-nowrap`}
                    >
                        FOV: {fovXDeg.toFixed(2)}° x {fovYDeg.toFixed(2)}° | {focalLength}mm
                    </div>
                </div>
            </div>
        </Html>
    );
}
