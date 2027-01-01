'use client';

import { useAppStore } from '@/stores/useAppStore';
import { Camera, Map as MapIcon, Aperture, ChevronUp } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useDeviceOrientation, deviceOrientationRef } from '@/hooks/useDeviceOrientation';
import { useCallback, useEffect, useRef, useState } from 'react';

type CalibrationPhase = 'idle' | 'running' | 'done' | 'failed';

export default function ViewModeWidget() {
    const [, setUiTick] = useState(0);
    const [collapsed, setCollapsed] = useState(false);
    const collapseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const [calibrationPhase, setCalibrationPhase] = useState<CalibrationPhase>('idle');
    const [calibrationProgress, setCalibrationProgress] = useState(0);
    const [stabilityHint, setStabilityHint] = useState<'good' | 'noisy'>('good');
    const timersRef = useRef<{
        intervalId: ReturnType<typeof setInterval> | null;
        timeoutId: ReturnType<typeof setTimeout> | null;
        clearStatusId: ReturnType<typeof setTimeout> | null;
    }>({
        intervalId: null,
        timeoutId: null,
        clearStatusId: null,
    });

    const viewMode = useAppStore((s) => s.viewMode);
    const setViewMode = useAppStore((s) => s.setViewMode);
    const sidebarOpen = useAppStore((s) => s.sidebarOpen);
    const followOrientation = useAppStore((s) => s.followOrientation);
    const setFollowOrientation = useAppStore((s) => s.setFollowOrientation);
    const addArHealthSample = useAppStore((s) => s.addArHealthSample);
    const { isSupported, permission, requestAndStart, stop } = useDeviceOrientation();

    const clearCalibrationTimers = useCallback(() => {
        if (timersRef.current.intervalId) clearInterval(timersRef.current.intervalId);
        if (timersRef.current.timeoutId) clearTimeout(timersRef.current.timeoutId);
        if (timersRef.current.clearStatusId) clearTimeout(timersRef.current.clearStatusId);
        timersRef.current.intervalId = null;
        timersRef.current.timeoutId = null;
        timersRef.current.clearStatusId = null;
    }, []);

    const scheduleCollapse = useCallback((delay = 3500) => {
        if (collapseTimerRef.current) clearTimeout(collapseTimerRef.current);
        collapseTimerRef.current = setTimeout(() => setCollapsed(true), delay);
    }, []);

    const calibrateAR = useCallback(async () => {
        clearCalibrationTimers();
        setCalibrationPhase('running');
        setCalibrationProgress(0);
        setStabilityHint('good');

        stop();
        setFollowOrientation(false);

        const granted = await requestAndStart();
        if (!granted) {
            setCalibrationPhase('failed');
            setCalibrationProgress(0);
            addArHealthSample({
                timestamp: Date.now(),
                success: false,
                jitterDeg: Math.round(deviceOrientationRef.headingJitter),
                stableRatio: 0,
            });
            timersRef.current.clearStatusId = setTimeout(() => setCalibrationPhase('idle'), 2400);
            return;
        }

        const durationMs = 3000;
        const stepMs = 100;
        const totalSteps = Math.ceil(durationMs / stepMs);
        let currentStep = 0;
        let stableSamples = 0;
        let samples = 0;

        timersRef.current.intervalId = setInterval(() => {
            currentStep += 1;
            samples += 1;

            const stable = !deviceOrientationRef.needsCalibration && deviceOrientationRef.headingJitter < 7;
            if (stable) stableSamples += 1;
            setStabilityHint(stable ? 'good' : 'noisy');
            setCalibrationProgress(Math.min(100, Math.round((currentStep / totalSteps) * 100)));
        }, stepMs);

        timersRef.current.timeoutId = setTimeout(() => {
            clearCalibrationTimers();
            const stableRatio = samples > 0 ? stableSamples / samples : 0;
            const success = deviceOrientationRef.active && !deviceOrientationRef.needsCalibration && stableRatio >= 0.55;
            setFollowOrientation(success);
            addArHealthSample({
                timestamp: Date.now(),
                success,
                jitterDeg: Math.round(deviceOrientationRef.headingJitter),
                stableRatio,
            });
            setCalibrationPhase(success ? 'done' : 'failed');
            if (!success) setFollowOrientation(false);
            timersRef.current.clearStatusId = setTimeout(() => {
                setCalibrationPhase('idle');
                scheduleCollapse(1500); // Auto-hide widget un poco después de terminar
            }, 2400);
        }, durationMs + 80);
    }, [addArHealthSample, clearCalibrationTimers, requestAndStart, scheduleCollapse, setFollowOrientation, stop]);

    const handleActivateCameraMode = useCallback(() => {
        setViewMode('camera');
        if (isSupported && !followOrientation) {
            if (collapseTimerRef.current) clearTimeout(collapseTimerRef.current);
            void calibrateAR();
            return;
        }
        scheduleCollapse();
    }, [calibrateAR, followOrientation, isSupported, scheduleCollapse, setViewMode]);

    const handleActivateVaultMode = useCallback(() => {
        setViewMode('vault');
        scheduleCollapse();
    }, [setViewMode, scheduleCollapse]);

    const toggleGyro = useCallback(async () => {
        if (followOrientation) {
            stop();
            setFollowOrientation(false);
            scheduleCollapse(2000);
        } else {
            if (collapseTimerRef.current) clearTimeout(collapseTimerRef.current); // No colapsar mientras calibra
            await calibrateAR();
        }
    }, [calibrateAR, followOrientation, scheduleCollapse, setFollowOrientation, stop]);

    useEffect(() => {
        const timer = setInterval(() => setUiTick((v) => v + 1), 800);
        return () => {
            clearInterval(timer);
            clearCalibrationTimers();
            if (collapseTimerRef.current) clearTimeout(collapseTimerRef.current);
        };
    }, [clearCalibrationTimers]);

    const needsCalibration = followOrientation && deviceOrientationRef.needsCalibration;
    const jitter = Math.round(deviceOrientationRef.headingJitter);
    const showCalibrationCard =
        isSupported && (
            permission === 'denied' ||
            needsCalibration ||
            calibrationPhase !== 'idle'
        );

    const arStatusText =
        calibrationPhase === 'running'
            ? `Comprobando sensores… ${calibrationProgress}%`
            : calibrationPhase === 'done'
                ? 'Sensores estables'
                : calibrationPhase === 'failed'
                    ? 'Sensores inestables'
                    : !isSupported
                        ? 'Este dispositivo no soporta giroscopio.'
                        : needsCalibration
                            ? `Deriva magnética detectada (jitter ${jitter}°)`
                            : followOrientation
                                ? 'Giroscopio activo'
                                : permission === 'denied'
                                    ? 'Permiso denegado: activa sensores en el navegador'
                                    : 'Modo manual activo';

    const methodText = followOrientation ? 'Método: giroscopio' : 'Método: manual';

    // ── Chip colapsado ─────────────────────────────────────────────────────────
    if (collapsed) {
        return (
            <button
                type="button"
                onClick={() => { 
                    setCollapsed(false);
                    scheduleCollapse(8000); // Si no hacen nada en 8s, se oculta de nuevo
                }}
                className={cn(
                    'fixed bottom-20 right-4 z-[80] flex min-h-11 items-center gap-2 px-4 py-2 rounded-full border glass-blur-heavy shadow-xl transition-all active:scale-95 pointer-events-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:bottom-6',
                    // En escritorio el panel lateral mide 52 px plegado y 340 px abierto: no taparlo.
                    sidebarOpen ? 'hidden md:flex md:right-[356px]' : 'md:right-[68px]',
                    viewMode === 'camera'
                        ? 'bg-cyan-500/20 border-cyan-500/40 text-cyan-300'
                        : 'bg-blue-600/20 border-blue-500/40 text-blue-300'
                )}
                title="Cambiar modo de vista"
                aria-label="Cambiar modo de vista"
            >
                {viewMode === 'camera' ? <Camera className="w-3.5 h-3.5" /> : <MapIcon className="w-3.5 h-3.5" />}
                <span className="text-[11px] font-bold tracking-widest uppercase">
                    {viewMode === 'camera' ? 'CÁMARA' : 'BÓVEDA'}
                </span>
                <ChevronUp className="w-3 h-3 opacity-50" />
            </button>
        );
    }

    // ── Panel expandido ────────────────────────────────────────────────────────
    return (
        <div className={cn(
            'fixed bottom-28 right-4 z-[80] flex flex-col items-end gap-3 pointer-events-none transition-[right] md:bottom-6',
            sidebarOpen ? 'hidden md:flex md:right-[356px]' : 'md:right-[68px]'
        )}>
            <div className="flex bg-black/75 glass-blur-heavy border border-white/15 rounded-full p-1 shadow-2xl pointer-events-auto">
                <button
                    type="button"
                    onClick={handleActivateVaultMode}
                    aria-pressed={viewMode === 'vault'}
                    className={cn(
                        'flex min-h-11 items-center gap-2 px-4 py-2 rounded-full text-[11px] font-bold tracking-widest transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        viewMode === 'vault'
                            ? 'bg-blue-600 text-white shadow-[0_0_15px_rgba(37,99,235,0.4)]'
                            : 'text-white/70 hover:text-white'
                    )}
                >
                    <MapIcon className="w-3.5 h-3.5" />
                    BÓVEDA
                </button>
                <button
                    type="button"
                    onClick={handleActivateCameraMode}
                    aria-pressed={viewMode === 'camera'}
                    className={cn(
                        'flex min-h-11 items-center gap-2 px-4 py-2 rounded-full text-[11px] font-bold tracking-widest transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        viewMode === 'camera'
                            ? 'bg-cyan-400 text-slate-950 shadow-[0_0_15px_rgba(34,211,238,0.35)]'
                            : 'text-white/70 hover:text-white'
                    )}
                >
                    <Camera className="w-3.5 h-3.5" />
                    CÁMARA
                </button>
            </div>

            {isSupported && (
                <button
                    type="button"
                    aria-pressed={followOrientation}
                    onClick={() => { void toggleGyro(); }}
                    className={cn(
                        'atlas-card animate-in fade-in slide-in-from-right-4 duration-500 flex min-h-11 items-center gap-3 rounded-2xl px-4 py-3 text-left pointer-events-auto cursor-pointer transition-all active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        followOrientation ? 'border-cyan-500/40 bg-cyan-500/10' : 'border-white/10 bg-black/60 opacity-90'
                    )}
                >
                    <div className="relative">
                        <Aperture className={cn(
                            'w-4 h-4 transition-colors',
                            followOrientation ? 'text-cyan-300 motion-reduce:animate-none animate-[spin_4s_linear_infinite]' : 'text-white/60'
                        )} />
                        {followOrientation && <div className="absolute inset-0 bg-cyan-300/20 blur-md rounded-full" />}
                    </div>
                    <div className="flex flex-col">
                        <span className={cn(
                            'text-[11px] font-bold tracking-[0.2em] uppercase leading-none mb-1',
                            followOrientation ? 'text-cyan-100' : 'text-white/70'
                        )}>
                            {followOrientation ? 'Giroscopio Activo' : 'Giroscopio Apagado'}
                        </span>
                        <span className="text-[11px] text-white/70 font-mono">{arStatusText}</span>
                        <span className="text-[11px] text-white/60 font-mono mt-1">{methodText}</span>
                    </div>
                </button>
            )}

            {showCalibrationCard && (
                <div className="atlas-panel pointer-events-auto max-w-[290px] rounded-2xl px-3.5 py-3">
                    <p className="text-[11px] text-white/78 uppercase tracking-[0.18em] font-semibold mb-1.5">Comprobación de sensores</p>
                    <p className="text-[11px] text-white/55 leading-relaxed mb-2.5">
                        {calibrationPhase === 'running'
                            ? 'Mueve el móvil en forma de 8 durante 3 segundos.'
                            : needsCalibration
                                ? 'Señal magnética inestable. Haz un movimiento en forma de 8 y recalibra.'
                                : permission === 'denied'
                                    ? 'La vista manual sigue disponible. Si quieres apuntar con el móvil, activa el permiso de sensores en el navegador.'
                                    : 'Puedes usar navegación manual o giroscopio. La cámara y los sensores se procesan solo en este dispositivo; no se graban ni suben.'}
                    </p>

                    {calibrationPhase === 'running' && (
                        <>
                            <div className="w-full h-1.5 rounded-full bg-white/10 overflow-hidden mb-2">
                                <div
                                    className={cn(
                                        'h-full transition-all duration-150',
                                        stabilityHint === 'good' ? 'bg-emerald-400/80' : 'bg-amber-400/80'
                                    )}
                                    style={{ width: `${calibrationProgress}%` }}
                                />
                            </div>
                            <p
                                className={cn(
                                    'text-[11px] mb-2.5 font-mono',
                                    stabilityHint === 'good' ? 'text-emerald-300/80' : 'text-amber-300/80'
                                )}
                            >
                                {stabilityHint === 'good' ? 'Señal estable' : 'Señal ruidosa, sigue moviendo'}
                            </p>
                        </>
                    )}

                    {calibrationPhase === 'done' && (
                        <p className="text-[11px] mb-2.5 font-mono text-emerald-300/80">Sensores estables. Para afinar la puntería usa «Alinear con un astro».</p>
                    )}
                    {calibrationPhase === 'failed' && (
                        <p className="text-[11px] mb-2.5 font-mono text-red-300/80">No se pudo estabilizar. Aléjate de metal y repite la comprobación.</p>
                    )}

                    <button
                        onClick={calibrateAR}
                        disabled={calibrationPhase === 'running'}
                        className="w-full rounded-xl border border-cyan-400/35 bg-cyan-500/18 text-cyan-100 text-[11px] font-bold tracking-[0.16em] py-2 hover:bg-cyan-500/26 transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
                    >
                        {calibrationPhase === 'running'
                            ? 'Comprobando…'
                            : needsCalibration || calibrationPhase === 'failed'
                                ? 'Repetir comprobación'
                                : 'Activar Giroscopio'}
                    </button>
                </div>
            )}
        </div>
    );
}
