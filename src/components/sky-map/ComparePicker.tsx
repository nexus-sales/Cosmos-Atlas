'use client';

import { useState } from 'react';
import { ArrowUpRight, Search, X } from 'lucide-react';
import { useLocalSkySearch, type SearchResult } from '@/hooks/useLocalSkySearch';
import { useCatalog } from '@/stores/useCatalogStore';
import { resolveTrackedBody } from '@/lib/astronomy/trackedBody';
import type { TrackTarget } from '@/lib/astronomy/domePlan';
import type { Observer } from '@/types/celestial';

interface Props {
    time: Date;
    observer: Observer;
    objects: TrackTarget[];
    onAdd: (obj: TrackTarget) => void;
    onClose: () => void;
}

export function ComparePicker({ time, observer, objects, onAdd, onClose }: Props) {
    const [query, setQuery] = useState('');
    const [error, setError] = useState('');
    const results = useLocalSkySearch(query, true).filter(result => !objects.some(o => o.name === result.name));
    const pick = (entry: SearchResult) => {
        if (entry.resultType === 'error') return;
        const obj = entry.resultType === 'satellite' ? { kind: 'satellite' as const, key: entry.key, name: entry.name }
            : entry.resultType === 'body' ? resolveTrackedBody(entry.name, time, observer, useCatalog.getState().solarSystemBodies)
            : entry.object;
        if (obj) onAdd(obj);
        else setError('Sin coordenadas para esta fecha.');
    };
    return <div className="absolute inset-0 z-30 flex justify-center bg-[#020817]/70 p-3 pt-16 backdrop-blur-sm md:pt-24"
        onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
        <section className="flex h-fit max-h-[min(68dvh,460px)] w-full max-w-[410px] flex-col overflow-hidden rounded-2xl border border-sky-200/20 bg-[#0a1c30] shadow-2xl">
            <div className="flex min-h-14 items-center gap-3 border-b border-white/10 px-4">
                <Search size={17} className="shrink-0 text-cyan-200"/>
                <input autoFocus aria-label="Buscar para comparar" autoComplete="off" placeholder="Nombre o catálogo · M31, Luna, ISS…"
                    value={query} onChange={e => { setError(''); setQuery(e.target.value); }}
                    onKeyDown={e => { if (e.key === 'Enter' && results[0]) pick(results[0]); }}
                    className="min-w-0 flex-1 bg-transparent py-3 text-base outline-none placeholder:text-sm placeholder:text-slate-400" />
                <button type="button" aria-label="Cerrar comparación" onClick={onClose} className="grid size-9 place-items-center"><X size={18}/></button>
            </div>
            <p className="px-4 pt-3 pb-1 text-xs text-cyan-200">{error || (results.length ? 'Añade un objeto al mismo reloj · Hasta tres recorridos' : 'Sin coincidencias nuevas. Prueba otro nombre o código.')}</p>
            <div className="min-h-0 overflow-y-auto p-2">
                {results.map(r => <button type="button" key={r.resultType + ('object' in r && 'id' in r.object ? r.object.id : r.name)}
                    onClick={() => pick(r)} className="flex min-h-11 w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm hover:bg-cyan-200/10 focus-visible:bg-cyan-200/10">
                    <span className="flex-1 truncate">{r.name}</span>
                    <span className="max-w-[35%] truncate text-xs text-slate-400">{r.resultType === 'dso' ? r.object.id : r.resultType === 'satellite' ? 'Satélite' :
                        r.resultType === 'body' ? (r.desc?.startsWith('Cometa') ? 'Cometa' : 'Sistema Solar') : 'Estrella'}</span>
                    <ArrowUpRight size={14} className="text-cyan-200"/>
                </button>)}
            </div>
        </section>
    </div>;
}
