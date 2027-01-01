'use client';

import { useCallback, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import dynamic from 'next/dynamic';
import { Bot, BookOpen, Compass as CompassIcon, LocateFixed, MapPin, Play, Search, Shield, Square, Telescope } from 'lucide-react';
import { useAppStore } from '@/stores/useAppStore';
import { useDeviceOrientation, deviceOrientationRef } from '@/hooks/useDeviceOrientation';
import CelestialSearch from './CelestialSearch';
import MiniCompass from './MiniCompass';
import { cn } from '@/lib/utils';

const SolarSystemMap = dynamic(() => import('@/components/sky-map/SolarSystemMap'), { ssr: false });
const ScientificSkyView = dynamic(() => import('@/components/sky-map/ScientificSkyView'), { ssr: false });

interface HeaderProps {
    onRequestLocation?: () => void;
}

export default function Header({ onRequestLocation }: HeaderProps) {
    const time = useAppStore((state) => state.time);
    const observer = useAppStore((state) => state.observer);
    const geolocation = useAppStore((state) => state.geolocation);
    const isTourActive = useAppStore((state) => state.isTourActive);
    const setIsTourActive = useAppStore((state) => state.setIsTourActive);
    const sidebarOpen = useAppStore((state) => state.sidebarOpen);
    const setSidebarOpen = useAppStore((state) => state.setSidebarOpen);
    const followOrientation = useAppStore((state) => state.followOrientation);
    const setFollowOrientation = useAppStore((state) => state.setFollowOrientation);
    const viewMode = useAppStore((state) => state.viewMode);
    const setViewMode = useAppStore((state) => state.setViewMode);
    const isLive = useAppStore((state) => state.isLive);
    const setIsLive = useAppStore((state) => state.setIsLive);
    const aiAstronomer = useAppStore((state) => state.settings.aiAstronomer ?? true);
    const toggleSetting = useAppStore((state) => state.toggleSetting);
    const setSelectedObject = useAppStore((state) => state.setSelectedObject);
    const setTargetedObject = useAppStore((state) => state.setTargetedObject);
    const setFocusedConstellation = useAppStore((state) => state.setFocusedConstellation);
    const mounted = useSyncExternalStore(
        () => () => undefined,
        () => true,
        () => false,
    );
    const [showSolar, setShowSolar] = useState(false);
    const [showScientificSky, setShowScientificSky] = useState(false);
    const [searchOpen, setSearchOpen] = useState(false);
    const [arFeedback, setArFeedback] = useState<string | null>(null);
    const { isSupported, requestAndStart, stop } = useDeviceOrientation();

    const formatTime = (date: Date) => {
        return date.toLocaleTimeString('es-ES', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: false,
        });
    };

    const formatDate = (date: Date) => {
        return date.toLocaleDateString('es-ES', {
            weekday: 'short',
            day: 'numeric',
            month: 'short',
        });
    };

    const handleARToggle = useCallback(async () => {
        setArFeedback(null);
        if (followOrientation || viewMode === 'camera') {
            stop();
            setFollowOrientation(false);
            setViewMode('vault');
            return;
        }

        if (!isSupported) {
            setArFeedback('Este dispositivo no soporta sensores de orientación para AR.');
            window.setTimeout(() => setArFeedback(null), 4000);
            return;
        }
        const granted = await requestAndStart();
        if (!granted) {
            setFollowOrientation(false);
            setArFeedback('Permiso de sensores denegado. Actívalo en los ajustes del navegador.');
            window.setTimeout(() => setArFeedback(null), 4500);
            return;
        }
        setViewMode('camera');
        setFollowOrientation(!!deviceOrientationRef.active);
    }, [followOrientation, isSupported, requestAndStart, setFollowOrientation, setViewMode, stop, viewMode]);

    const toggleAstronomer = useCallback(() => {
        const nextEnabled = !aiAstronomer;
        toggleSetting('aiAstronomer');
        if (nextEnabled) window.dispatchEvent(new CustomEvent('cosmos:open-ai-astronomer'));
        else window.dispatchEvent(new CustomEvent('cosmos:close-ai-astronomer'));
    }, [aiAstronomer, toggleSetting]);

    const openSolarSystem = useCallback(() => {
        setTargetedObject(null);
        setSelectedObject(null);
        setFocusedConstellation(null);
        window.dispatchEvent(new CustomEvent('cosmos:close-ai-astronomer'));
        setShowSolar(true);
    }, [setFocusedConstellation, setSelectedObject, setTargetedObject]);

    const gpsLabel = geolocation.source === 'gps' && geolocation.accuracyM != null
        ? `±${Math.round(geolocation.accuracyM)}m`
        : 'GPS';

    const arActive = followOrientation;

    return (
        <>
            <header className="atlas-panel !overflow-visible h-14 md:h-16 !border-x-0 !border-t-0 flex items-center justify-between gap-3 px-2.5 md:px-6 z-20 shrink-0">
                
                {/* 1. Navigation & Search Group */}
                <div className="flex items-center gap-2 lg:gap-4 flex-1">
                    <div className="md:hidden">
                        <MiniCompass />
                    </div>

                    <div className="hidden min-w-0 flex-1 sm:block md:max-w-xs lg:max-w-sm">
                        <CelestialSearch />
                    </div>

                    <button
                        type="button"
                        onClick={() => setSearchOpen(true)}
                        title="Buscar objeto"
                        aria-label="Buscar objeto"
                        aria-expanded={searchOpen}
                        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] text-white/75 transition-colors hover:border-blue-400/40 hover:text-blue-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:hidden"
                    >
                        <Search className="h-5 w-5" />
                    </button>
                    
                    <div className="hidden lg:flex flex-col ml-2 text-left">
                        <div className="flex items-center gap-2 text-[11px] text-white/60 tracking-[0.2em] uppercase mb-0.5 font-semibold">
                            <MapPin className="w-3 h-3" />
                            Ubicación
                        </div>
                        <div className="text-sm font-mono text-blue-200/90 font-medium">
                            {Math.abs(observer.lat).toFixed(2)}°{observer.lat < 0 ? 'S' : 'N'} {Math.abs(observer.lon).toFixed(2)}°{observer.lon < 0 ? 'O' : 'E'}
                        </div>
                    </div>
                </div>

                {/* 2. Tools & Actions Group */}
                <div className="flex shrink-0 items-center gap-1.5 md:gap-2.5 font-mono">
                    <div className="hidden sm:flex items-center bg-white/[0.02] border border-white/[0.06] rounded-xl p-1 gap-1">
                        <button
                            type="button"
                            onClick={() => setIsTourActive(!isTourActive)}
                            title={isTourActive ? 'Detener tour' : 'Tour del cielo'}
                            aria-label={isTourActive ? 'Detener tour del cielo' : 'Iniciar tour del cielo'}
                            aria-pressed={isTourActive}
                            className={cn(
                                'flex min-h-10 items-center gap-1.5 px-3 py-2 rounded-lg text-[11px] font-bold tracking-widest uppercase transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                                isTourActive
                                    ? 'bg-blue-500/20 text-blue-200'
                                    : 'text-white/75 hover:bg-white/[0.06] hover:text-white'
                            )}
                        >
                            {isTourActive ? <Square className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                            <span className="hidden lg:inline">{isTourActive ? 'Stop' : 'Tour'}</span>
                        </button>

                        <button
                            type="button"
                            onClick={openSolarSystem}
                            title="Sistema Solar"
                            aria-label="Abrir mapa del Sistema Solar"
                            className="flex min-h-10 items-center gap-1.5 px-3 py-2 rounded-lg text-[11px] font-bold tracking-widest uppercase transition-all text-white/75 hover:bg-white/[0.06] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                            <CompassIcon className="w-3.5 h-3.5" />
                            <span className="hidden lg:inline">Sistema</span>
                        </button>

                        <button
                            type="button"
                            onClick={() => setShowScientificSky(true)}
                            title="Vía Láctea científica HiPS"
                            aria-label="Abrir Vía Láctea científica HiPS"
                            className="flex min-h-10 items-center gap-1.5 px-3 py-2 rounded-lg text-[11px] font-bold tracking-widest uppercase transition-all text-white/75 hover:bg-white/[0.06] hover:text-cyan-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                            <Telescope className="w-3.5 h-3.5" />
                            <span className="hidden xl:inline">HiPS</span>
                        </button>
                    </div>

                    <div className="h-6 w-px bg-white/10 hidden md:block mx-1"></div>

                    <button
                        type="button"
                        onClick={() => setIsLive(true)}
                        title={isLive ? 'Tiempo real activo' : 'Volver a tiempo real'}
                        aria-label={isLive ? 'Tiempo real activo' : 'Volver a tiempo real'}
                        aria-pressed={isLive}
                        className={cn(
                            'flex min-h-11 w-[72px] shrink-0 flex-col items-center justify-center rounded-xl px-1 py-1 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:w-[92px]',
                            isLive ? 'text-blue-300 hover:bg-white/[0.04]' : 'border border-amber-400/40 bg-amber-500/15 text-amber-200'
                        )}
                    >
                        <div className="text-[16px] md:text-[18px] tabular-nums leading-none font-bold glow-text">
                            {mounted ? formatTime(time) : '--:--:--'}
                        </div>
                        <div className="hidden md:block whitespace-nowrap text-[11px] text-white/65 uppercase mt-1 tracking-wider font-semibold">
                            {isLive ? (mounted ? formatDate(time) : '...') : 'Tiempo real'}
                        </div>
                        {!isLive && <span className="mt-0.5 text-[11px] font-bold uppercase tracking-widest text-amber-200 md:hidden">Real</span>}
                    </button>

                    <div className="flex items-center bg-white/[0.02] border border-white/[0.06] rounded-xl p-0.5 gap-0.5 md:p-1 md:gap-1">
                        <button
                            type="button"
                            onClick={handleARToggle}
                            title={arActive ? 'Desactivar AR' : 'Activar AR'}
                            aria-label={arActive ? 'Desactivar modo AR' : 'Activar modo AR'}
                            aria-pressed={arActive}
                            className={cn(
                                'flex h-11 w-11 shrink-0 flex-col items-center justify-center rounded-lg text-[11px] font-bold leading-none transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                                arActive
                                    ? 'bg-cyan-500/25 text-cyan-100 shadow-[0_0_18px_rgba(34,211,238,0.16)]'
                                    : 'text-white/75 hover:bg-white/[0.08] hover:text-cyan-100'
                            )}
                        >
                            <Shield className="mb-0.5 h-3.5 w-3.5" />
                            AR
                        </button>

                        <button
                            type="button"
                            onClick={onRequestLocation}
                            title="Activar GPS"
                            aria-label="Activar ubicación GPS"
                            className={cn(
                                'hidden h-11 min-w-11 shrink-0 items-center justify-center gap-1 rounded-lg px-2 text-[11px] font-bold uppercase leading-none transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring min-[380px]:flex',
                                geolocation.source === 'gps'
                                    ? 'bg-emerald-500/20 text-emerald-200'
                                    : 'text-white/75 hover:bg-white/[0.08] hover:text-emerald-100'
                            )}
                        >
                            <LocateFixed className="h-3.5 w-3.5" />
                            <span className="max-w-[34px] truncate">{gpsLabel}</span>
                        </button>

                        <button
                            type="button"
                            onClick={toggleAstronomer}
                            title={aiAstronomer ? 'Desactivar IA astronómica' : 'Activar IA astronómica'}
                            aria-label={aiAstronomer ? 'Desactivar asistente IA astronómica' : 'Activar asistente IA astronómica'}
                            aria-pressed={aiAstronomer}
                            className={cn(
                                'flex h-11 w-11 shrink-0 items-center justify-center rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                                aiAstronomer
                                    ? 'bg-cyan-500/25 text-cyan-100'
                                    : 'text-white/75 hover:bg-white/[0.08] hover:text-cyan-100'
                            )}
                        >
                            <Bot className="h-5 w-5" />
                        </button>

                        <button
                            type="button"
                            onClick={() => setSidebarOpen(!sidebarOpen)}
                            title={sidebarOpen ? 'Cerrar panel' : 'Abrir panel'}
                            aria-label={sidebarOpen ? 'Cerrar panel lateral' : 'Abrir panel lateral'}
                            aria-expanded={sidebarOpen}
                            className={cn(
                                'flex h-11 w-11 shrink-0 items-center justify-center rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                                sidebarOpen
                                    ? 'bg-blue-500/25 text-blue-100'
                                    : 'text-white/75 hover:bg-white/[0.08] hover:text-blue-100'
                            )}
                        >
                            <BookOpen className="h-5 w-5" />
                        </button>
                    </div>
                </div>
            </header>

            {arFeedback && (
                <div role="alert" className="fixed left-1/2 top-[calc(env(safe-area-inset-top)+4.5rem)] z-[95] -translate-x-1/2 max-w-[92vw] rounded-xl border border-amber-400/40 bg-[#050b16]/95 px-4 py-2.5 text-center text-xs text-amber-100 shadow-2xl backdrop-blur-md">
                    {arFeedback}
                </div>
            )}

            {searchOpen && (
                <div className="atlas-panel fixed inset-x-3 top-[calc(env(safe-area-inset-top)+4.25rem)] z-[90] rounded-2xl p-3 sm:hidden">
                    <CelestialSearch />
                    <button
                        onClick={() => setSearchOpen(false)}
                        className="mt-2 w-full rounded-xl border border-white/10 bg-white/[0.04] hover:bg-white/[0.08] py-2 text-[11px] font-bold uppercase tracking-widest text-white/80 transition-colors"
                    >
                        Cerrar
                    </button>
                </div>
            )}

            {mounted && showSolar && createPortal(
                <SolarSystemMap onClose={() => setShowSolar(false)} />,
                document.body,
            )}
            {mounted && showScientificSky && createPortal(
                <ScientificSkyView onClose={() => setShowScientificSky(false)} />,
                document.body,
            )}
        </>
    );
}
