'use client';

import { useState, useEffect, useRef } from 'react';
import { useClockRevision, useTrackPreview } from './SkyTrack';
import { useAppStore } from '@/stores/useAppStore';
import { Clock, Play, Pause, RotateCcw } from 'lucide-react';
import { cn } from '@/lib/utils';
import { motion, AnimatePresence } from 'framer-motion';

const SPEEDS = [
    { label: '1h/s', daysPerSec: 1 / 24 },
    { label: '1d/s', daysPerSec: 1 },
    { label: '1sem/s', daysPerSec: 7 },
    { label: '1m/s', daysPerSec: 30 },
];

const SIDEREAL_DAY_DAYS = 0.99726968;

function toDatetimeLocalValue(date: Date): string {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function toJulianDate(date: Date): number {
    return date.getTime() / 86_400_000 + 2440587.5;
}

const PRESET_JUMPS = [
    { label: '-1a', days: -365 },
    { label: '-1m', days: -30 },
    { label: '-1sem', days: -7 },
    { label: '-1d', days: -1 },
    { label: '-1ds', days: -SIDEREAL_DAY_DAYS },
];

export default function TimeTravelControls({ embedded = false }: { embedded?: boolean }) {
    const revision = useClockRevision();
    return <ClockControls key={revision} embedded={embedded} />;
}

function ClockControls({ embedded }: { embedded: boolean }) {
    const setTime = useAppStore((s) => s.setTime);
    const isLive = useAppStore((s) => s.isLive);
    const setIsLive = useAppStore((s) => s.setIsLive);
    const storeTime = useAppStore((s) => s.time);

    const preview = useTrackPreview();
    const [expanded, setExpanded] = useState(false);
    const [offsetDays, setOffsetDays] = useState(0);
    const [playing, setPlaying] = useState(false);
    const [speedIdx, setSpeedIdx] = useState(1);
    const refMsRef = useRef(storeTime.getTime());
    const offsetDaysRef = useRef(0);
    const rafRef = useRef<number | null>(null);

    const updateOffset = (days: number) => {
        offsetDaysRef.current = days;
        setOffsetDays(days);
    };

    // Capture current live time as reference and switch to time travel
    const enterTimeTravel = () => {
        if (isLive) {
            const now = storeTime.getTime();
            refMsRef.current = now;
            setIsLive(false);
        }
    };

    const applyOffset = (days: number) => {
        setTime(new Date(refMsRef.current + days * 86_400_000));
    };

    const handleSlider = (e: React.ChangeEvent<HTMLInputElement>) => {
        const days = Number(e.target.value);
        enterTimeTravel();
        updateOffset(days);
        applyOffset(days);
    };

    const handlePreset = (deltaDays: number) => {
        enterTimeTravel();
        const newOffset = offsetDaysRef.current + deltaDays;
        updateOffset(newOffset);
        applyOffset(newOffset);
    };

    const togglePlay = () => {
        enterTimeTravel();
        setPlaying((p) => !p);
    };

    const goLive = () => {
        setPlaying(false);
        updateOffset(0);
        setIsLive(true);
        setTime(new Date()); // sincroniza al instante, sin esperar al siguiente tick del reloj en vivo
    };

    // Playback animation usando requestAnimationFrame (sin jitter de setInterval 50ms)
    useEffect(() => {
        if (!playing || preview) return;
        let lastFrame = performance.now();
        let lastUiCommit = lastFrame;

        const tick = (now: number) => {
            const dtSec = Math.min(0.2, (now - lastFrame) / 1000);
            lastFrame = now;
            const newOffset = offsetDaysRef.current + SPEEDS[speedIdx].daysPerSec * dtSec;
            offsetDaysRef.current = newOffset;
            if (now - lastUiCommit >= 80) {
                lastUiCommit = now;
                setOffsetDays(newOffset);
                setTime(new Date(refMsRef.current + newOffset * 86_400_000));
            }
            rafRef.current = requestAnimationFrame(tick);
        };
        rafRef.current = requestAnimationFrame(tick);
        return () => {
            if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
            rafRef.current = null;
        };
    }, [playing, speedIdx, setTime, preview]);

    const handleDateInput = (e: React.ChangeEvent<HTMLInputElement>) => {
        if (!e.target.value) return;
        const parsed = new Date(e.target.value);
        if (Number.isNaN(parsed.getTime())) return;
        enterTimeTravel();
        const newOffset = (parsed.getTime() - refMsRef.current) / 86_400_000;
        updateOffset(newOffset);
        setTime(parsed);
    };

    const displayDate = storeTime;

    const formatOffset = () => {
        if (Math.abs(offsetDays) < 0.042) return '±0';
        const sign = offsetDays > 0 ? '+' : '−';
        const abs = Math.abs(offsetDays);
        if (abs >= 365) return `${sign}${(abs / 365).toFixed(1)}a`;
        if (abs >= 30) return `${sign}${Math.round(abs / 30)}m`;
        if (abs >= 1) return `${sign}${Math.round(abs)}d`;
        return `${sign}${Math.round(abs * 24)}h`;
    };

    const sliderValue = isLive ? 0 : Math.max(-3650, Math.min(3650, offsetDays));

    return (
        <div className={embedded
            ? "relative w-full flex flex-col items-center gap-2 select-none pointer-events-auto"
            : "absolute bottom-6 left-1/2 -translate-x-1/2 z-30 flex flex-col items-center gap-2 select-none pointer-events-auto"
        }>
            <AnimatePresence>
                {expanded && (
                    <motion.div
                        initial={{ opacity: 0, y: 8, scale: 0.98 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: 8, scale: 0.98 }}
                        transition={{ duration: 0.15 }}
                        className={embedded
                            ? "bg-black/90 glass-blur-heavy border border-white/10 rounded-2xl px-5 py-4 w-full shadow-[0_8px_32px_rgba(0,0,0,0.6)]"
                            : "bg-black/90 glass-blur-heavy border border-white/10 rounded-2xl px-5 py-4 w-[520px] shadow-[0_8px_32px_rgba(0,0,0,0.6)]"
                        }
                    >
                        {/* Date / time header */}
                        <div className="flex items-start justify-between mb-3.5">
                            <div className="font-mono">
                                <div className="text-[15px] font-bold text-blue-300 tracking-wide">
                                    {displayDate.toLocaleDateString('es-ES', {
                                        weekday: 'short',
                                        day: 'numeric',
                                        month: 'long',
                                        year: 'numeric',
                                    })}
                                </div>
                                <div className="text-[11px] text-white/65 mt-0.5 tabular-nums flex items-center gap-2">
                                    <span>
                                        {displayDate.toLocaleTimeString('es-ES', {
                                            hour: '2-digit',
                                            minute: '2-digit',
                                            second: '2-digit',
                                        })}
                                    </span>
                                    <span className="text-white/55">JD {toJulianDate(displayDate).toFixed(3)}</span>
                                </div>
                            </div>
                            <div className="flex flex-col items-end gap-1.5">
                                {isLive ? (
                                    <div className="flex items-center gap-1.5 text-[11px] text-emerald-300 font-mono font-bold tracking-widest mt-0.5">
                                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 motion-reduce:animate-none animate-pulse" />
                                        EN VIVO
                                    </div>
                                ) : (
                                    <span className="text-[13px] text-amber-300 font-mono font-bold mt-0.5">
                                        {formatOffset()}
                                    </span>
                                )}
                                <input
                                    type="datetime-local"
                                    aria-label="Seleccionar fecha y hora exacta"
                                    value={toDatetimeLocalValue(displayDate)}
                                    onChange={handleDateInput}
                                    className="rounded border border-white/15 bg-white/5 px-2 py-1 font-mono text-[11px] text-white/85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [color-scheme:dark]"
                                />
                            </div>
                        </div>

                        {/* Timeline slider */}
                        <input
                            type="range"
                            min={-3650}
                            max={3650}
                            step={0.1}
                            value={sliderValue}
                            onChange={handleSlider}
                            aria-label="Línea de tiempo: desplazarse entre −10 y +10 años"
                            title="Línea de tiempo"
                            className="w-full cursor-pointer accent-blue-500"
                        />
                        <div className="flex justify-between text-[11px] text-white/55 font-mono mt-0.5">
                            <span>−10 años</span>
                            <span>HOY</span>
                            <span>+10 años</span>
                        </div>

                        {/* Preset jumps + play button */}
                        <div className="flex flex-wrap items-center justify-center gap-1.5 mt-3.5" role="group" aria-label="Saltos temporales">
                            {PRESET_JUMPS.map((p) => (
                                <button
                                    key={p.label}
                                    type="button"
                                    onClick={() => handlePreset(p.days)}
                                    aria-label={`Retroceder ${p.label.slice(1)}`}
                                    className={cn(
                                        'text-[11px] font-mono text-white/70 hover:text-blue-300 transition-all px-2.5 rounded-lg border border-white/15 hover:border-blue-500/40 hover:bg-blue-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                                        embedded ? 'min-h-11 min-w-11' : 'py-1.5'
                                    )}
                                >
                                    {p.label}
                                </button>
                            ))}

                            <button
                                type="button"
                                onClick={togglePlay}
                                aria-label={playing ? 'Pausar viaje temporal' : 'Reproducir viaje temporal'}
                                className={cn(
                                    'mx-1 w-11 h-11 rounded-full flex items-center justify-center border transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                                    playing
                                        ? 'bg-amber-500/20 border-amber-500/50 text-amber-300 shadow-[0_0_16px_rgba(245,158,11,0.25)]'
                                        : 'bg-blue-500/15 border-blue-500/40 text-blue-200 hover:bg-blue-500/25'
                                )}
                            >
                                {playing
                                    ? <Pause className="w-4 h-4" />
                                    : <Play className="w-4 h-4 ml-0.5" />
                                }
                            </button>

                            {[...PRESET_JUMPS].reverse().map((p) => (
                                <button
                                    key={`fwd-${p.label}`}
                                    type="button"
                                    onClick={() => handlePreset(-p.days)}
                                    aria-label={`Avanzar ${p.label.slice(1)}`}
                                    className={cn(
                                        'text-[11px] font-mono text-white/70 hover:text-blue-300 transition-all px-2.5 rounded-lg border border-white/15 hover:border-blue-500/40 hover:bg-blue-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                                        embedded ? 'min-h-11 min-w-11' : 'py-1.5'
                                    )}
                                >
                                    +{p.label.slice(1)}
                                </button>
                            ))}
                        </div>

                        {/* Selector de velocidad + botón de tiempo real */}
                        <div className="flex flex-wrap items-center justify-between gap-2 mt-3 pt-2.5 border-t border-white/10">
                            <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Velocidad de reproducción">
                                <span className="text-[11px] text-white/55 font-mono tracking-widest uppercase mr-1" aria-hidden="true">
                                    VEL:
                                </span>
                                {SPEEDS.map((s, i) => {
                                    const isPressed = speedIdx === i;
                                    return (
                                        <button
                                            key={i}
                                            type="button"
                                            onClick={() => setSpeedIdx(i)}
                                            aria-label={`Velocidad ${s.label}`}
                                            aria-pressed={isPressed}
                                            className={cn(
                                                'text-[11px] font-mono px-2 rounded border transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                                                embedded ? 'min-h-11' : 'py-1',
                                                isPressed
                                                    ? 'text-blue-200 border-blue-400/60 bg-blue-500/20'
                                                    : 'text-white/65 border-white/15 hover:text-white hover:border-white/30'
                                            )}
                                        >
                                            {s.label}
                                        </button>
                                    );
                                })}
                            </div>
                            <button
                                type="button"
                                onClick={goLive}
                                className={cn(
                                    'flex items-center gap-1.5 text-[11px] font-mono font-bold text-emerald-300 hover:text-emerald-200 px-3 rounded-lg border border-emerald-500/40 hover:border-emerald-400/60 hover:bg-emerald-500/10 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                                    embedded ? 'min-h-11' : 'py-1.5'
                                )}
                            >
                                <RotateCcw className="w-3 h-3" />
                                AHORA
                            </button>
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>

            {/* Toggle pill */}
            <button
                type="button"
                onClick={() => setExpanded((e) => !e)}
                aria-expanded={expanded}
                aria-label={expanded ? 'Cerrar controles de tiempo' : 'Abrir controles de viaje temporal'}
                className={cn(
                    'flex min-h-11 items-center gap-2.5 px-4 py-2 rounded-full border glass-blur transition-all shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    !isLive
                        ? 'bg-[#070b14]/90 border-amber-400/50 text-amber-200 shadow-[0_0_20px_rgba(245,158,11,0.2)]'
                        : expanded
                            ? 'bg-[#070b14]/90 border-blue-400/50 text-blue-200'
                            : 'bg-black/75 border-white/15 text-white/75 hover:text-white hover:border-white/30'
                )}
            >
                <Clock className="w-3.5 h-3.5" />
                <span className="text-[11px] font-mono font-bold tracking-widest uppercase">
                    {isLive ? 'Tiempo Real' : `Viaje Temporal  ${formatOffset()}`}
                </span>
                {isLive && (
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 motion-reduce:animate-none animate-pulse" />
                )}
            </button>
        </div>
    );
}
