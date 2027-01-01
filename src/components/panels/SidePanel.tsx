'use client';

import { useState, useEffect, useRef, useSyncExternalStore } from 'react';
import { motion, AnimatePresence, useMotionValue, useTransform } from 'framer-motion';
import { useAppStore } from '@/stores/useAppStore';
import { Target, Info, BookOpen, Layers, Grid3X3, ChevronRight, ChevronLeft, ChevronDown, X, Moon, Mountain, Camera, Satellite, Globe, CloudRain, Settings2, Crosshair, Sparkles, CalendarClock, ShieldCheck } from 'lucide-react';
import { cn } from '@/lib/utils';
import ChallengeTab from '@/components/panels/ChallengeTab';
import ObjectInfoTab from '@/components/panels/ObjectInfoTab';
import GuideTab from '@/components/panels/GuideTab';
import MeteorShowerInfo from '@/components/panels/MeteorShowerInfo';
import DailyEventsPanel from '@/components/panels/DailyEventsPanel';
import UpcomingConjunctions from '@/components/panels/UpcomingConjunctions';
import ObservationJournal from '@/components/panels/ObservationJournal';
import { getSkyCulture, SKY_CULTURES, type SkyCultureId } from '@/data/skyCultures';
import { DSO_IMAGES } from '@/data/dsoImages';
import TonightPlanner from '@/components/panels/TonightPlanner';
import { useTerrain } from '@/hooks/useTerrain';

type TabType = 'challenge' | 'info' | 'guide';

function useIsMobile() {
    return useSyncExternalStore(
        (onStoreChange) => {
            const mq = window.matchMedia('(max-width: 767px)');
            mq.addEventListener('change', onStoreChange);
            return () => mq.removeEventListener('change', onStoreChange);
        },
        () => window.matchMedia('(max-width: 767px)').matches,
        () => false
    );
}

function useOnlineStatus() {
    return useSyncExternalStore(
        (onStoreChange) => {
            window.addEventListener('online', onStoreChange);
            window.addEventListener('offline', onStoreChange);
            return () => {
                window.removeEventListener('online', onStoreChange);
                window.removeEventListener('offline', onStoreChange);
            };
        },
        () => navigator.onLine,
        () => true
    );
}

function ConnectionStatusBadge() {
    const isOnline = useOnlineStatus();
    const terrain = useTerrain();

    if (!isOnline) {
        return (
            <span className="flex items-center gap-1.5 text-amber-300" role="status" aria-live="polite">
                <span className="w-2 h-2 bg-amber-400 rounded-full" aria-hidden="true" /> SIN RED
            </span>
        );
    }

    if (terrain.status === 'unavailable') {
        return (
            <span className="flex items-center gap-1.5 text-amber-300" role="status" aria-live="polite" title="Algún proveedor externo no respondió">
                <span className="w-2 h-2 bg-amber-400 rounded-full" aria-hidden="true" /> DEGRADADO
            </span>
        );
    }

    return (
        <span className="flex items-center gap-1.5 text-emerald-400" role="status" aria-live="polite">
            <span className="w-2 h-2 bg-emerald-400 rounded-full motion-reduce:animate-none animate-pulse" aria-hidden="true" /> EN LÍNEA
        </span>
    );
}

// ── Shared panel content ─────────────────────────────────────────────────────
function PanelContent({
    activeTab,
    setActiveTab,
    onClose,
    isMobile,
}: {
    activeTab: TabType;
    setActiveTab: (t: TabType) => void;
    onClose: () => void;
    isMobile: boolean;
}) {
    const showGrid = useAppStore((state) => state.settings.showGrid);
    const showConstellations = useAppStore((state) => state.settings.showConstellations);
    const showConstellationArt = useAppStore((state) => state.settings.showConstellationArt);
    const showConstellationBoundaries = useAppStore((state) => state.settings.showConstellationBoundaries);
    const showAsterisms = useAppStore((state) => state.settings.showAsterisms);
    const showMilkyWay = useAppStore((state) => state.settings.showMilkyWay);
    const showEcliptic = useAppStore((state) => state.settings.showEcliptic);
    const showSatellites = useAppStore((state) => state.settings.showSatellites);
    const showStarlink = useAppStore((state) => state.settings.showStarlink);
    const showComets = useAppStore((state) => state.settings.showComets ?? true);
    const nightMode = useAppStore((state) => state.settings.nightMode);
    const exploreDeepSky = useAppStore((state) => state.settings.exploreDeepSky ?? false);
    const followTarget = useAppStore((state) => state.settings.followTarget);
    const bortleScale = useAppStore((state) => state.settings.bortleScale);
    const setBortleScale = useAppStore((state) => state.setBortleScale);
    const horizonMode = useAppStore((state) => state.horizonMode ?? 'solid');
    const setHorizonMode = useAppStore((state) => state.setHorizonMode);
    const showFOV = useAppStore((state) => state.settings.showFOV);
    const focalLength = useAppStore((state) => state.settings.focalLength);
    const telescopeMode = useAppStore((state) => state.settings.telescopeMode);
    const setFOVParams = useAppStore((state) => state.setFOVParams);
    const toggleSetting = useAppStore((state) => state.toggleSetting);
    const satelliteInfo = useAppStore((state) => state.satelliteInfo);
    const skyCultureId = useAppStore((state) => state.skyCultureId);
    const setSkyCultureId = useAppStore((state) => state.setSkyCultureId);
    const skyCulture = getSkyCulture(skyCultureId);

    const tabs = [
        { id: 'challenge', label: 'RETO', icon: Target },
        { id: 'info', label: 'OBJETO', icon: Info },
        { id: 'guide', label: 'GUÍA', icon: BookOpen },
    ] as const;

    const [layersOpen, setLayersOpen] = useState(false);
    const [bortleOpen, setBortleOpen] = useState(false);
    const [satellitesOpen, setSatellitesOpen] = useState(false);
    const [fovOpen, setFovOpen] = useState(false);
    const [eventsOpen, setEventsOpen] = useState(false);
    const [meteorsOpen, setMeteorsOpen] = useState(false);
    const [conjOpen, setConjOpen] = useState(false);
    const [journalOpen, setJournalOpen] = useState(false);
    const [plannerOpen, setPlannerOpen] = useState(false);
    const [privacyOpen, setPrivacyOpen] = useState(false);
    const [creditsOpen, setCreditsOpen] = useState(false);

    return (
        <>
            {/* Tab bar */}
            <div className="flex border-b border-white/10 h-12 shrink-0 items-center">
                {tabs.map((tab) => {
                    const Icon = tab.icon;
                    const isActive = activeTab === tab.id;
                    return (
                        <button
                            key={tab.id}
                            type="button"
                            onClick={() => setActiveTab(tab.id as TabType)}
                            className={cn(
                                'flex-1 flex flex-col items-center justify-center gap-1 transition-all relative overflow-hidden h-full cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
                                isActive ? 'text-blue-300' : 'text-white/60 hover:text-white'
                            )}
                        >
                            <Icon className="w-4 h-4" />
                            <span className="text-[11px] font-bold tracking-[0.2em]">{tab.label}</span>
                            {isActive && <div className="absolute bottom-0 left-[20%] right-[20%] h-[3px] bg-blue-500 rounded-t-full shadow-[0_0_12px_rgba(59,130,246,0.8)]" />}
                        </button>
                    );
                })}
                <button
                    onClick={onClose}
                    className={cn(
                        "flex items-center justify-center transition-colors shrink-0 border-l border-white/10 h-full cursor-pointer",
                        isMobile ? "w-16 bg-white/5 hover:bg-red-500/30 text-white/60" : "w-12 text-white/30 hover:text-white/60"
                    )}
                    aria-label="Cerrar panel"
                >
                    {isMobile ? <X className="w-5 h-5" /> : <ChevronRight className="w-5 h-5" />}
                </button>
            </div>

            {/* Scrollable content */}
            <div className="flex-1 overflow-y-auto custom-scrollbar">
                <div className="p-5">
                    {activeTab === 'challenge' && <ChallengeTab />}
                    {activeTab === 'info' && <ObjectInfoTab onGoToGuide={() => setActiveTab('guide')} />}
                    {activeTab === 'guide' && <GuideTab />}
                </div>

                {/* Accordions sin líneas duras (premium look) */}
                <div className="border-t border-white/10 pt-2 flex flex-col gap-1 px-2 pb-4">
                    <AccordionSection title="Control Center (Capas)" icon={<Settings2 className="w-4 h-4" />} isOpen={layersOpen} onToggle={() => setLayersOpen(!layersOpen)}>
                        <div className="flex flex-col gap-3">
                            {/* Bloque 1: Modo Observación */}
                            <div className="grid grid-cols-2 gap-2">
                                <motion.button
                                    whileHover={{ scale: 1.02 }}
                                    whileTap={{ scale: 0.95 }}
                                    onClick={() => toggleSetting('nightMode')}
                                    className={cn(
                                        'flex flex-col items-center justify-center p-3 rounded-xl border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                                        nightMode ? 'bg-red-950/50 border-red-400/60 text-red-200 shadow-[0_0_15px_rgba(239,68,68,0.2)]' : 'bg-white/5 border-white/10 text-white/65 hover:bg-white/10 hover:text-white'
                                    )}
                                >
                                    <Moon className="w-5 h-5 mb-1" />
                                    <span className="text-[11px] font-bold tracking-widest uppercase">Nocturno</span>
                                </motion.button>
                                <motion.button
                                    whileHover={{ scale: 1.02 }}
                                    whileTap={{ scale: 0.95 }}
                                    onClick={() => toggleSetting('followTarget')}
                                    className={cn(
                                        'flex flex-col items-center justify-center p-3 rounded-xl border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                                        followTarget ? 'bg-blue-500/25 border-blue-400/60 text-blue-200 shadow-[0_0_15px_rgba(59,130,246,0.2)]' : 'bg-white/5 border-white/10 text-white/65 hover:bg-white/10 hover:text-white'
                                    )}
                                >
                                    <Crosshair className="w-5 h-5 mb-1" />
                                    <span className="text-[11px] font-bold tracking-widest uppercase">Seguir</span>
                                </motion.button>
                            </div>

                            <button type="button" onClick={() => toggleSetting('exploreDeepSky')} aria-pressed={exploreDeepSky} className={cn('rounded-xl border p-3 text-left', exploreDeepSky ? 'border-cyan-300/40 bg-cyan-400/10 text-cyan-100' : 'border-white/10 text-white/70')}>
                                <span className="block text-xs font-semibold">Explorar cielo profundo</span>
                                <span className="mt-1 block text-[11px] leading-relaxed text-white/50">{exploreDeepSky ? 'Realce ilustrativo independiente de Bortle.' : 'Atenuación orientativa de objetos según Bortle.'}</span>
                            </button>

                            {/* Bloque 2: Entorno Celeste */}
                            <div className="bg-white/[0.02] border border-white/5 rounded-xl p-2 grid grid-cols-3 gap-1">
                                {([
                                    { key: 'showGrid', label: 'GRID', icon: Grid3X3, active: showGrid },
                                    { key: 'showEcliptic', label: 'ECLÍPT.', icon: Layers, active: showEcliptic },
                                    { key: 'showConstellations', label: 'CONST.', icon: Layers, active: showConstellations },
                                    { key: 'showConstellationArt', label: 'FIGURAS', icon: Sparkles, active: showConstellationArt },
                                    { key: 'showConstellationBoundaries', label: 'LÍMITES', icon: Grid3X3, active: showConstellationBoundaries },
                                    { key: 'showAsterisms', label: 'ASTER.', icon: Sparkles, active: showAsterisms },
                                    { key: 'showMilkyWay', label: 'VÍA L.', icon: Sparkles, active: showMilkyWay },
                                    { key: 'showFOV', label: 'ENCUADRE', icon: Camera, active: showFOV }
                                ] as const).map(({ key, label, icon: Icon, active }) => (
                                    <button
                                        key={key}
                                        onClick={() => toggleSetting(key)}
                                        className={cn(
                                            'flex min-h-11 flex-col items-center justify-center p-2 rounded-lg transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                                            active ? 'bg-white/15 text-white shadow-inner' : 'text-white/60 hover:text-white hover:bg-white/10'
                                        )}
                                    >
                                        <Icon className="w-3.5 h-3.5 mb-1 opacity-80" />
                                        <span className="text-[11px] font-bold tracking-wider">{label}</span>
                                    </button>
                                ))}
                            </div>

                            <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
                                <span className="mb-2 block text-[11px] font-bold uppercase tracking-[0.18em] text-white/45">
                                    Horizonte
                                </span>
                                <div className="grid grid-cols-3 gap-1">
                                    {([
                                        { id: 'solid', label: 'Sólido' },
                                        { id: 'translucent', label: 'Traslúcido' },
                                        { id: 'hidden', label: 'Oculto' },
                                    ] as const).map((opt) => (
                                        <button
                                            key={opt.id}
                                            type="button"
                                            onClick={() => setHorizonMode(opt.id)}
                                            aria-pressed={horizonMode === opt.id}
                                            className={cn(
                                                'rounded-lg border min-h-10 py-1.5 text-[11px] font-bold transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                                                horizonMode === opt.id
                                                    ? 'border-cyan-400/60 bg-cyan-500/20 text-cyan-100'
                                                    : 'border-white/10 bg-white/5 text-white/65 hover:bg-white/10 hover:text-white'
                                            )}
                                        >
                                            {opt.label}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
                                <label htmlFor="sky-culture" className="mb-2 block text-[11px] font-bold uppercase tracking-[0.18em] text-white/45">
                                    Lectura del cielo
                                </label>
                                <select
                                    id="sky-culture"
                                    value={skyCultureId}
                                    onChange={(event) => setSkyCultureId(event.target.value as SkyCultureId)}
                                    className="w-full rounded-lg border border-white/10 bg-[#101827] px-3 py-2 text-xs text-white outline-none focus:border-blue-400/60"
                                >
                                    {SKY_CULTURES.map((culture) => <option key={culture.id} value={culture.id}>{culture.name}</option>)}
                                </select>
                                <p className="mt-2 text-[11px] leading-relaxed text-white/65">{skyCulture.tradition}</p>
                                <p className="mt-1 text-[11px] uppercase tracking-wider text-blue-300">
                                    {skyCulture.asterisms.length} asterismos · {skyCulture.region}
                                </p>
                                <p className="mt-1 truncate text-[11px] text-white/55" title={skyCulture.sources.join(' · ')}>
                                    Fuente: {skyCulture.sources[0]}
                                </p>
                            </div>

                            {/* Bloque 3: Objetos Extra */}
                            <div className="grid grid-cols-4 gap-2">
                                {([
                                    { key: 'showComets', label: 'COMETAS', icon: CloudRain, active: showComets },
                                    { key: 'showSatellites', label: 'SATÉLITES', icon: Satellite, active: showSatellites },
                                    { key: 'showStarlink', label: 'STARLINK', icon: Globe, active: showStarlink },
                                    { key: 'telescopeMode', label: 'TELESCOPIO', icon: Camera, active: telescopeMode }
                                ] as const).map(({ key, label, icon: Icon, active }) => (
                                    <button
                                        key={key}
                                        onClick={() => toggleSetting(key)}
                                        className={cn(
                                            'flex min-h-11 flex-col items-center justify-center py-2.5 rounded-lg border transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                                            active ? 'bg-cyan-900/40 border-cyan-400/50 text-cyan-200' : 'bg-white/5 border-white/10 text-white/60 hover:bg-white/10 hover:text-white'
                                        )}
                                    >
                                        <Icon className="w-4 h-4 mb-1" />
                                        <span className="text-[11px] font-bold tracking-wider">{label}</span>
                                    </button>
                                ))}
                            </div>
                        </div>
                    </AccordionSection>

                    <AccordionSection title={`Contaminación: Bortle ${bortleScale}`} icon={<Mountain className="w-4 h-4" />} isOpen={bortleOpen} onToggle={() => setBortleOpen(!bortleOpen)}>
                        <div className="space-y-3">
                            <div className="flex gap-1 justify-between">
                                {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((val) => (
                                    <button key={val} type="button" aria-pressed={bortleScale === val} aria-label={`Escala Bortle ${val}`} onClick={() => setBortleScale(val)} className={cn("flex-1 min-h-10 py-1.5 rounded-md text-[11px] font-mono transition-all border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer", bortleScale === val ? "bg-blue-500/25 border-blue-400/60 text-blue-200" : "bg-white/5 border-white/10 text-white/65 hover:bg-white/10")}>
                                        {val}
                                    </button>
                                ))}
                            </div>
                            <div className="text-[11px] text-blue-300 font-medium uppercase tracking-[0.1em] text-center bg-blue-500/10 py-1 rounded">
                                {bortleScale <= 2 ? "Cielo Primigenio" : bortleScale <= 4 ? "Rural" : bortleScale <= 6 ? "Suburbano" : "Ciudad Muy Brillante"}
                            </div>
                        </div>
                    </AccordionSection>

                    <AccordionSection title="Satélites" icon={<Satellite className="w-4 h-4" />} isOpen={satellitesOpen} onToggle={() => setSatellitesOpen(!satellitesOpen)}>
                        <div className="grid grid-cols-2 gap-2">
                            <div className="atlas-card rounded-lg p-2">
                                <div className="flex items-center gap-2 text-[11px] font-bold text-white/70 mb-1">
                                    <div className="w-2 h-2 rounded-full bg-white shadow-[0_0_6px_white]" /> ISS/HUBBLE
                                </div>
                                <div className="text-[11px] text-blue-300 font-mono">{satelliteInfo.visibleSpecial} visibles</div>
                            </div>
                            <div className="atlas-card rounded-lg p-2">
                                <div className="flex items-center gap-2 text-[11px] font-bold text-white/70 mb-1">
                                    <div className="w-2 h-2 rounded-full bg-[#4ade80] shadow-[0_0_6px_#4ade80]" /> STARLINK
                                </div>
                                <div className="text-[11px] text-blue-300 font-mono">{satelliteInfo.visibleStarlink} visibles</div>
                            </div>
                        </div>
                    </AccordionSection>

                    {showFOV && (
                        <AccordionSection title="Ajustes de Captura" icon={<Camera className="w-4 h-4" />} isOpen={fovOpen} onToggle={() => setFovOpen(!fovOpen)}>
                            <div className="space-y-4">
                                <div className="space-y-2">
                                    <div className="flex justify-between text-[11px] font-mono text-white/60">
                                        <span>Distancia Focal</span>
                                        <span className="text-blue-400 font-bold">{focalLength}mm</span>
                                    </div>
                                    <input
                                        type="range"
                                        min="10"
                                        max="3000"
                                        step="10"
                                        aria-label="Distancia focal"
                                        title="Distancia focal"
                                        value={focalLength}
                                        onChange={(e) => setFOVParams({ focalLength: Number(e.target.value) })}
                                        className="w-full h-1.5 bg-white/5 rounded-full appearance-none accent-blue-500 cursor-pointer"
                                    />
                                </div>
                                <div className="flex gap-2">
                                    <button onClick={() => setFOVParams({ sensorWidth: 36, sensorHeight: 24 })} className="flex-1 py-1.5 rounded-lg text-[11px] font-bold bg-white/5 border border-white/10 text-white/40 hover:text-white shadow-sm transition-all cursor-pointer">Full Frame</button>
                                    <button onClick={() => setFOVParams({ sensorWidth: 23.6, sensorHeight: 15.6 })} className="flex-1 py-1.5 rounded-lg text-[11px] font-bold bg-white/5 border border-white/10 text-white/40 hover:text-white shadow-sm transition-all cursor-pointer">APS-C</button>
                                </div>
                            </div>
                        </AccordionSection>
                    )}

                    <AccordionSection title="Esta noche" icon={<CalendarClock className="w-4 h-4" />} isOpen={plannerOpen} onToggle={() => setPlannerOpen(!plannerOpen)}>
                        <TonightPlanner />
                    </AccordionSection>

                    <AccordionSection title="Eventos del Día" icon={<Globe className="w-4 h-4" />} isOpen={eventsOpen} onToggle={() => setEventsOpen(!eventsOpen)}>
                        <DailyEventsPanel />
                    </AccordionSection>

                    <AccordionSection title="Conjunciones Próximas" icon={<Sparkles className="w-4 h-4" />} isOpen={conjOpen} onToggle={() => setConjOpen(!conjOpen)}>
                        <UpcomingConjunctions />
                    </AccordionSection>
                    <AccordionSection title="Diario de Observación" icon={<BookOpen className="w-4 h-4" />} isOpen={journalOpen} onToggle={() => setJournalOpen(!journalOpen)}>
                        <ObservationJournal />
                    </AccordionSection>
                    <AccordionSection title="Meteoros" icon={<CloudRain className="w-4 h-4" />} isOpen={meteorsOpen} onToggle={() => setMeteorsOpen(!meteorsOpen)}>
                        <MeteorShowerInfo />
                    </AccordionSection>
                    <AccordionSection title="Privacidad y datos" icon={<ShieldCheck className="w-4 h-4" />} isOpen={privacyOpen} onToggle={() => setPrivacyOpen(!privacyOpen)}>
                        <PrivacyControls />
                    </AccordionSection>
                    <AccordionSection title="Créditos y fuentes" icon={<Info className="w-4 h-4" />} isOpen={creditsOpen} onToggle={() => setCreditsOpen(!creditsOpen)}>
                        <CreditsSection />
                    </AccordionSection>
                </div>
            </div>

            {/* Footer */}
            <div className="mt-auto border-t border-white/10 p-4 shrink-0 bg-black/40">
                <div className="flex items-center justify-between text-[11px] font-bold tracking-[0.2em] uppercase">
                    <span className="text-white/50">SISTEMA ATLAS</span>
                    <ConnectionStatusBadge />
                </div>
            </div>
        </>
    );
}

// ── Bottom Sheet (mobile) ─────────────────────────────────────────────────────
// Altura via CSS dvh — se adapta a rotación y colapso de barra de dirección
// sin necesitar JS ni listeners de resize.
const SHEET_HEIGHT_CSS = '56svh';
// Valor numérico usado sólo para la motion value inicial y los dragConstraints.
// Se sobreescribe con CSS — no importa si no refleja el tamaño exacto.
const SHEET_HEIGHT_PX = 700;

function BottomSheet({
    open,
    onClose,
    activeTab,
    setActiveTab,
}: {
    open: boolean;
    onClose: () => void;
    activeTab: TabType;
    setActiveTab: (t: TabType) => void;
}) {
    const y = useMotionValue(open ? 0 : SHEET_HEIGHT_PX);
    const dragHandleOpacity = useTransform(y, [0, SHEET_HEIGHT_PX * 0.4], [1, 0.3]);
    const isDraggingRef = useRef(false);

    // Sync open state → y
    useEffect(() => {
        if (!open) {
            y.set(SHEET_HEIGHT_PX);
        } else {
            y.set(0);
        }
    }, [open, y]);

    return (
        <AnimatePresence>
            {open && (
                <>
                    {/* Backdrop */}
                    <motion.div
                        key="bs-backdrop"
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: 0.2 }}
                        className="fixed inset-0 bg-black/60 z-40"
                        onClick={onClose}
                    />

                    {/* Sheet — altura CSS para que respete dvh y safe-area */}
                    <motion.div
                        key="bs-sheet"
                        className="atlas-panel digital-grit !border-x-0 !border-b-0 !fixed bottom-0 left-0 right-0 z-50 flex flex-col rounded-t-3xl"
                        style={{
                            height: SHEET_HEIGHT_CSS,
                            y,
                            paddingBottom: 'env(safe-area-inset-bottom)',
                        }}
                        initial={{ y: SHEET_HEIGHT_PX }}
                        animate={{ y: 0 }}
                        exit={{ y: SHEET_HEIGHT_PX }}
                        transition={{ type: 'spring', stiffness: 380, damping: 38 }}
                    >
                        {/* Drag handle — único punto de arrastre (sin drag anidado roto) */}
                        <motion.div
                            className="flex justify-center pt-3 pb-1 shrink-0 cursor-grab active:cursor-grabbing touch-none"
                            style={{ opacity: dragHandleOpacity }}
                            drag="y"
                            dragConstraints={{ top: 0, bottom: SHEET_HEIGHT_PX }}
                            dragElastic={0.1}
                            onDrag={(_, info) => { y.set(Math.max(0, info.offset.y)); }}
                            onDragEnd={(_, info) => {
                                isDraggingRef.current = false;
                                if (info.offset.y > (typeof window !== 'undefined' ? window.innerHeight * 0.16 : 160) || info.velocity.y > 500) {
                                    onClose();
                                } else {
                                    y.set(0);
                                }
                            }}
                        >
                            <div className="w-10 h-1 rounded-full bg-white/25" />
                        </motion.div>

                        {/* Contenido — dragListener=false evita conflicto con scroll */}
                        <motion.div className="flex flex-col flex-1 overflow-hidden" dragListener={false}>
                            <PanelContent
                                activeTab={activeTab}
                                setActiveTab={setActiveTab}
                                onClose={onClose}
                                isMobile={true}
                            />
                        </motion.div>
                    </motion.div>
                </>
            )}
        </AnimatePresence>
    );
}

// ── Main export ───────────────────────────────────────────────────────────────
export default function SidePanel() {
    const [activeTab, setActiveTab] = useState<TabType>('guide');
    const selectedObject = useAppStore((state) => state.selectedObject);
    const sidebarOpen = useAppStore((state) => state.sidebarOpen);
    const setSidebarOpen = useAppStore((state) => state.setSidebarOpen);
    const isMobile = useIsMobile();

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect
        if (selectedObject) setActiveTab('info');
    }, [selectedObject]);

    // ── Mobile: render bottom sheet, no sidebar ──
    if (isMobile) {
        return (
            <BottomSheet
                open={sidebarOpen}
                onClose={() => setSidebarOpen(false)}
                activeTab={activeTab}
                setActiveTab={setActiveTab}
            />
        );
    }

    // ── Desktop: collapsible sidebar ──
    const tabs = [
        { id: 'challenge', label: 'RETO', icon: Target },
        { id: 'info', label: 'OBJETO', icon: Info },
        { id: 'guide', label: 'GUÍA', icon: BookOpen },
    ] as const;

    return (
        <motion.aside
            initial={false}
            animate={{ width: sidebarOpen ? 340 : 52 }}
            transition={{ type: 'spring', stiffness: 350, damping: 35 }}
            className="atlas-panel digital-grit !border-y-0 !border-r-0 relative h-full z-50 flex flex-col shrink-0"
        >
            {sidebarOpen ? (
                // Expanded desktop
                <PanelContent
                    activeTab={activeTab}
                    setActiveTab={setActiveTab}
                    onClose={() => setSidebarOpen(false)}
                    isMobile={false}
                />
            ) : (
                // Collapsed desktop — mini icon strip
                <div className="flex flex-col items-center py-2 gap-1">
                    <button
                        onClick={() => setSidebarOpen(true)}
                        className="flex items-center justify-center h-12 w-full text-white/30 hover:text-blue-400 hover:bg-white/5 transition-colors border-b border-white/10 cursor-pointer mb-1"
                        title="Abrir panel"
                        aria-label="Abrir panel"
                    >
                        <ChevronLeft className="w-4 h-4" />
                    </button>
                    {tabs.map((tab) => (
                        <button
                            key={tab.id}
                            onClick={() => { setActiveTab(tab.id as TabType); setSidebarOpen(true); }}
                            title={tab.label}
                            aria-label={tab.label}
                            className={cn(
                                'flex items-center justify-center w-9 h-9 rounded-lg transition-all cursor-pointer',
                                activeTab === tab.id ? 'text-blue-400 bg-blue-500/10' : 'text-white/25 hover:text-white/50 hover:bg-white/5'
                            )}
                        >
                            <tab.icon className="w-4 h-4" />
                        </button>
                    ))}
                </div>
            )}
        </motion.aside>
    );
}

const LOCAL_DATA_KEYS = [
    'cosmos-atlas-storage', 'cosmos-atlas-journal-v1', 'cosmos-search-history',
    'cosmos-atlas-guide-pinned-sections', 'cosmos_catalog_v2',
    'cosmos-atlas-tle-iss', 'cosmos-atlas-tle-hubble', 'cosmos-atlas-tle-tiangong',
    'cosmos-atlas-tle-noaa18', 'cosmos-atlas-tle-starlink',
];

function PrivacyControls() {
    const [confirming, setConfirming] = useState(false);

    const clearLocalData = async () => {
        LOCAL_DATA_KEYS.forEach((key) => window.localStorage.removeItem(key));
        window.sessionStorage.removeItem('cosmos_booted');
        if (typeof caches !== 'undefined') {
            try {
                const keys = await caches.keys();
                await Promise.all(keys.map((key) => caches.delete(key)));
            } catch {
                // Ignorar si Cache API no está disponible en el contexto actual.
            }
        }
        window.location.reload();
    };
    return (
        <div className="space-y-3 text-[11px] leading-relaxed text-white/70">
            <p>El diario, los ajustes y el historial se guardan solo en este navegador. Para calcular el relieve local se envían coordenadas redondeadas a 3 decimales (~110 m) a Open-Meteo; las consultas de nombres y catálogos pasan por el servidor hacia sus proveedores (CDS, ESA Gaia, JPL, CelesTrak).</p>
            <p>Al usar el Astrónomo IA en modo remoto se envía a OpenAI tu pregunta junto con el contexto del objeto seleccionado, la escala Bortle, la hora y tu ubicación redondeada a 1 decimal (~11 km), con <code className="font-mono text-white/85">store: false</code>. No se envía el diario. Las imágenes DSO y la vista HiPS contactan directamente con ESA/Hubble, Wikimedia Commons y CDS.</p>
            {!confirming ? (
                <button
                    type="button"
                    onClick={() => setConfirming(true)}
                    className="w-full min-h-11 rounded-lg border border-red-400/35 bg-red-500/15 px-3 py-2 font-bold uppercase tracking-wider text-red-200 hover:bg-red-500/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                    Borrar mis datos locales
                </button>
            ) : (
                <div role="alertdialog" aria-label="Confirmar borrado de datos locales" className="space-y-2 rounded-lg border border-red-400/40 bg-red-950/40 p-3">
                    <p className="text-[11px] text-red-100">¿Seguro? Se eliminarán ajustes, historial, cachés del navegador y diario locales. No afecta a copias externas descargadas (CSV/PNG).</p>
                    <div className="flex gap-2">
                        <button
                            type="button"
                            onClick={() => setConfirming(false)}
                            className="flex-1 min-h-11 rounded-lg border border-white/15 bg-white/10 px-3 py-2 font-bold text-white hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                            Cancelar
                        </button>
                        <button
                            type="button"
                            onClick={() => { void clearLocalData(); }}
                            className="flex-1 min-h-11 rounded-lg border border-red-400/50 bg-red-600/80 px-3 py-2 font-bold text-white hover:bg-red-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                            Sí, borrar
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
}

const UNIQUE_DSO_CREDITS = Array.from(
    new Set(Object.values(DSO_IMAGES).map((entry) => entry.credit).filter(Boolean))
).sort((a, b) => a.localeCompare(b, 'es'));

function CreditsSection() {
    return (
        <div className="space-y-2.5 text-[11px] leading-relaxed text-white/70">
            <p><strong className="text-white">Texturas planetarias:</strong> Solar System Scope (CC BY 4.0), basadas en datos de NASA.</p>
            <p><strong className="text-white">Catálogo NGC/IC (3.987 objetos):</strong> OpenNGC — Mattia Verga y colaboradores (CC BY-SA 4.0).</p>
            <p><strong className="text-white">Estrellas Hipparcos (14.211):</strong> ESA Hipparcos I/239 (VizieR).</p>
            <p><strong className="text-white">Constelaciones (88) y límites IAU:</strong> Delporte / Barbier / IAU.</p>
            <p><strong className="text-white">Relieve de horizonte:</strong> Copernicus DEM GLO-90 vía Open-Meteo.</p>
            <p><strong className="text-white">Cálculos y efemérides:</strong> astronomy-engine, satellite.js, CelesTrak, AMSAT, JPL SBDB, CDS Sesame/Aladin Lite y ESA Gaia DR3.</p>
            <div>
                <p className="font-semibold text-white mb-1">Créditos fotográficos DSO ({UNIQUE_DSO_CREDITS.length}):</p>
                <p className="text-white/60">{UNIQUE_DSO_CREDITS.join(' · ')}</p>
            </div>
        </div>
    );
}

function AccordionSection({ title, icon, isOpen, onToggle, children }: { title: string; icon: React.ReactNode; isOpen: boolean; onToggle: () => void; children: React.ReactNode }) {
    return (
        <div className="flex flex-col">
            <button
                type="button"
                aria-expanded={isOpen}
                onClick={onToggle}
                className={cn("flex items-center justify-between w-full p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset cursor-pointer", isOpen ? "bg-white/[0.03]" : "hover:bg-white/[0.02]")}
            >
                <div className="flex items-center gap-3">
                    <span className={cn("transition-colors", isOpen ? "text-blue-400" : "text-white/50")}>{icon}</span>
                    <span className={cn("text-[11px] font-bold tracking-widest uppercase transition-colors", isOpen ? "text-white" : "text-white/60")}>{title}</span>
                </div>
                <ChevronDown className={cn("w-4 h-4 text-white/50 transition-transform duration-300", isOpen ? "rotate-180 text-blue-300" : "")} />
            </button>
            {isOpen && (
                <div className="px-5 pb-5 pt-1">{children}</div>
            )}
        </div>
    );
}
