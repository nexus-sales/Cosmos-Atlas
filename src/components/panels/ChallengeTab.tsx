'use client';

import { useMemo } from 'react';
import { useCatalog } from '@/stores/useCatalogStore';
import { useAppStore } from '@/stores/useAppStore';
import { Trophy, Compass, Lightbulb } from 'lucide-react';
import { cn } from '@/lib/utils';

export default function ChallengeTab() {
    const challenges = useCatalog(s => s.challenges);
    const dayN = useMemo(() => {
        return Math.floor((new Date().getTime() - new Date(new Date().getFullYear(), 0, 0).getTime()) / 86400000);
    }, []);
    const foundChallenges = useAppStore((state) => state.foundChallenges);

    if (challenges.length === 0) {
        return (
            <div className="atlas-card rounded-lg p-5 text-center text-xs text-white/70">
                No hay retos disponibles todavía. Explora el cielo mientras se cargan los datos.
            </div>
        );
    }

    const challenge = challenges[dayN % challenges.length];
    const isFound = foundChallenges.includes(challenge.name);

    return (
        <div className="space-y-6">
            <div className={cn(
                "atlas-card p-5 rounded-lg transition-all relative overflow-hidden",
                isFound
                    ? '!border-green-500/30 shadow-[0_0_20px_rgba(34,197,94,0.1)]'
                    : '!border-yellow-500/20'
            )}>
                <div className="flex items-center justify-between mb-4">
                    <div className={cn(
                        "text-[11px] font-bold tracking-widest px-2 py-1 rounded",
                        isFound ? "bg-green-500/20 text-green-300" : "bg-yellow-500/20 text-amber-300"
                    )}>
                        {isFound ? '✓ COMPLETADO' : '◎ RETO DEL DÍA'}
                    </div>
                    <div className="text-[11px] text-white/60 font-mono">DÍA {dayN}</div>
                </div>

                <h3 className={cn(
                    "text-lg font-bold mb-3",
                    isFound ? "text-green-300" : "text-amber-300"
                )}>
                    {challenge.name}
                </h3>

                <p className="text-sm text-white/75 leading-relaxed mb-4 italic">
                    &ldquo;{challenge.hint}&rdquo;
                </p>

                {!isFound && (
                    <div className="flex items-center gap-2 text-[11px] text-amber-300">
                        <Compass className="w-3 h-3 motion-reduce:animate-none animate-spin-slow" />
                        <span>LOCALÍZALO EN LA ESFERA CELESTE</span>
                    </div>
                )}
            </div>

            <div className="atlas-card p-5 rounded-lg">
                <div className="flex items-center gap-2 mb-3 text-blue-300">
                    <Lightbulb className="w-4 h-4" />
                    <span className="text-[11px] font-bold tracking-widest uppercase">Dato Curioso</span>
                </div>
                <p className="text-sm text-white/70 leading-relaxed">
                    {challenge.fun}
                </p>
            </div>

            {foundChallenges.length > 0 && (
                <div className="space-y-3">
                    <h4 className="text-[11px] font-bold text-white/60 tracking-widest uppercase px-1">Tus Logros</h4>
                    <div className="grid grid-cols-1 gap-2">
                        {foundChallenges.map((c, i) => (
                            <div key={i} className="atlas-card flex items-center gap-3 p-3 !border-blue-500/20 rounded-md">
                                <Trophy className="w-4 h-4 text-amber-300" />
                                <span className="text-[11px] font-mono text-blue-200">{c} desbloqueado</span>
                            </div>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
}
