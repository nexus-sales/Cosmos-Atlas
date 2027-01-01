'use client';

import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useAppStore } from '@/stores/useAppStore';
import { ChevronRight, X, Star, Search, Layers, Clock, Camera } from 'lucide-react';
import { cn } from '@/lib/utils';

interface Step {
    icon: React.ReactNode;
    title: string;
    body: string;
    hint: string;
    accent: string; // Tailwind text color class
    bg: string;     // Tailwind/CSS gradient class
}

const STEPS: Step[] = [
    {
        icon: <Star className="w-8 h-8" />,
        title: 'Bienvenido a Cosmos Atlas',
        body: 'Tu planetario interactivo 3D. Explora el cielo nocturno con 14.211 estrellas Hipparcos, 88 constelaciones IAU y 3.987 objetos NGC/IC desde tu ubicación. Uso orientativo y divulgativo.',
        hint: 'Arrastra el cielo para rotar · Pincha o rueda para hacer zoom',
        accent: 'text-blue-300',
        bg: 'from-blue-900/30 to-transparent',
    },
    {
        icon: <Search className="w-8 h-8" />,
        title: 'Descubre el Universo',
        body: 'Toca cualquier estrella, planeta o nebulosa para obtener información detallada. Usa la barra de búsqueda para encontrar objetos celestes locales o consultar SIMBAD.',
        hint: 'Prueba buscar "M42" o "Andrómeda"',
        accent: 'text-purple-300',
        bg: 'from-purple-900/30 to-transparent',
    },
    {
        icon: <Layers className="w-8 h-8" />,
        title: 'Capas y Ajustes',
        body: 'Activa constelaciones, la Vía Láctea, cometas, satélites y el modo nocturno. Ajusta la contaminación lumínica con la escala Bortle para simular tu cielo local.',
        hint: 'Abre el panel lateral → "Control Center (Capas)"',
        accent: 'text-emerald-300',
        bg: 'from-emerald-900/30 to-transparent',
    },
    {
        icon: <Clock className="w-8 h-8" />,
        title: 'Viaja en el Tiempo',
        body: 'Usa el control de tiempo para explorar el cielo de −10 a +10 años respecto a hoy. Consulta efemérides planetarias, cometas y lluvias de meteoros.',
        hint: 'Escritorio: "Tiempo Real" abajo · Móvil: botón "Tiempo"',
        accent: 'text-amber-300',
        bg: 'from-amber-900/30 to-transparent',
    },
    {
        icon: <Camera className="w-8 h-8" />,
        title: 'Modo Cámara AR',
        body: 'Activa la cámara trasera y apunta tu teléfono al cielo. Cosmos Atlas superpone constelaciones, planetas y satélites apoyado en brújula y giroscopio (requiere calibración y puede haber deriva magnética).',
        hint: 'Botón AR en la cabecera, o el selector BÓVEDA · CÁMARA',
        accent: 'text-sky-300',
        bg: 'from-sky-900/30 to-transparent',
    },
];

export default function Onboarding() {
    const hasSeenOnboarding = useAppStore((s) => s.hasSeenOnboarding);
    const setHasSeenOnboarding = useAppStore((s) => s.setHasSeenOnboarding);
    const [step, setStep] = useState(0);

    if (hasSeenOnboarding) return null;

    const current = STEPS[step];
    const isLast = step === STEPS.length - 1;

    const finish = () => setHasSeenOnboarding(true);
    const next = () => (isLast ? finish() : setStep((s) => s + 1));

    return (
        <AnimatePresence>
            <motion.div
                key="onboarding-backdrop"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="fixed inset-0 z-[200] flex items-center justify-center p-4"
                style={{ background: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(8px)' }}
            >
                {/* Card */}
                <motion.div
                    key={`step-${step}`}
                    initial={{ opacity: 0, y: 24, scale: 0.97 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -16, scale: 0.97 }}
                    transition={{ type: 'spring', stiffness: 400, damping: 35 }}
                    className="relative w-full max-w-md rounded-3xl border border-white/10 overflow-hidden shadow-2xl"
                    style={{ background: 'linear-gradient(160deg, rgba(4,12,28,0.98) 0%, rgba(2,6,18,1) 100%)' }}
                >
                    {/* Accent glow */}
                    <div className={cn('absolute inset-0 bg-gradient-to-br opacity-30', current.bg)} aria-hidden="true" />

                    {/* Skip button */}
                    <button
                        type="button"
                        onClick={finish}
                        aria-label="Saltar introducción"
                        className="absolute top-3 right-3 z-20 w-11 h-11 flex items-center justify-center rounded-full text-white/65 hover:text-white hover:bg-white/10 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                        <X className="w-5 h-5" />
                    </button>

                    {/* Content */}
                    <div className="relative z-10 p-8 pt-8">
                        {/* Step indicators — pr-10 evita solape con el botón de cierre */}
                        <div className="flex gap-1.5 mb-6 pr-10" role="tablist" aria-label="Pasos de introducción">
                            {STEPS.map((_, i) => (
                                <button
                                    key={i}
                                    type="button"
                                    role="tab"
                                    aria-selected={i === step}
                                    aria-label={`Paso ${i + 1} de ${STEPS.length}`}
                                    onClick={() => setStep(i)}
                                    className="group flex min-h-11 items-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded px-0.5"
                                    style={{ flex: i === step ? 1 : '0 0 auto' }}
                                >
                                    <span
                                        className={cn(
                                            'block h-1.5 rounded-full transition-all duration-300',
                                            i === step ? 'w-full bg-blue-400' : 'w-6 bg-white/30 group-hover:bg-white/55'
                                        )}
                                    />
                                </button>
                            ))}
                        </div>

                        {/* Icon */}
                        <div className={cn('mb-5 w-14 h-14 rounded-2xl flex items-center justify-center border border-white/10', current.accent, 'bg-white/5')}>
                            {current.icon}
                        </div>

                        {/* Text */}
                        <h2 className="text-xl font-bold text-white mb-3 tracking-tight leading-snug">
                            {current.title}
                        </h2>
                        <p className="text-[14px] text-white/60 leading-relaxed mb-6">
                            {current.body}
                        </p>

                        {/* Hint */}
                        <div className="flex items-center gap-2 px-3 py-2.5 rounded-xl bg-white/[0.04] border border-white/10 mb-8">
                            <span className="text-[11px] font-bold tracking-widest uppercase text-white/55">Tip</span>
                            <span className="text-[11px] text-white/75 font-mono">{current.hint}</span>
                        </div>

                        {/* Actions */}
                        <div className="flex items-center justify-between">
                            <span className="text-[11px] text-white/55 font-mono tabular-nums">
                                {step + 1} / {STEPS.length}
                            </span>
                            <button
                                type="button"
                                onClick={next}
                                className={cn(
                                    'flex min-h-11 items-center gap-2 px-5 py-2.5 rounded-xl font-bold text-[13px] tracking-wide transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                                    isLast
                                        ? 'bg-blue-600 hover:bg-blue-500 text-white shadow-[0_0_24px_rgba(59,130,246,0.35)]'
                                        : 'bg-white/10 hover:bg-white/20 text-white border border-white/15'
                                )}
                                aria-label={isLast ? 'Comenzar a explorar' : 'Siguiente paso'}
                            >
                                {isLast ? 'Explorar' : 'Siguiente'}
                                <ChevronRight className="w-4 h-4" />
                            </button>
                        </div>
                    </div>
                </motion.div>
            </motion.div>
        </AnimatePresence>
    );
}
