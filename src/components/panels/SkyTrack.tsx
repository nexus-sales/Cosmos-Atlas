'use client';

import dynamic from 'next/dynamic';
import { Orbit, Radio } from 'lucide-react';
import { create } from 'zustand';
import { useAppStore } from '@/stores/useAppStore';
import { useCatalog } from '@/stores/useCatalogStore';
import { initialSession, trackPoint, type DomeSession, type SkyObject, type TrackTarget } from '@/lib/astronomy/domePlan';
import { isTrackedBody, resolveTrackedBody } from '@/lib/astronomy/trackedBody';
import { SATELLITE_OPTIONS } from '@/lib/astronomy/satelliteTracks';
import { GUIDE_POINT_PATTERN } from '@/lib/astronomy/starIdentification';

const ExteriorDome = dynamic(() => import('@/components/sky-map/ExteriorDome'), { ssr: false });

interface TrackState {
    preview: DomeSession | null;
    previous: DomeSession | null;
    revision: number;
}

const useTrack = create<TrackState>(() => ({ preview: null, previous: null, revision: 0 }));
export const useTrackPreview = () => useTrack(s => !!s.preview);
export const useClockRevision = () => useTrack(s => s.revision);

function closePreview() {
    useTrack.setState({ preview: null });
}

function goLive() {
    const store = useAppStore.getState();
    if (store.targetedObject?.kind === 'planet' && store.targetedObject.symbol === '🛰') store.pauseTargetTracking();
    store.setTime(new Date());
    store.setIsLive(true);
    useTrack.setState(s => ({ preview: null, revision: s.revision + 1, previous: null }));
}

export function openSatelliteTrack(key: string, instant?: Date) {
    const sat = SATELLITE_OPTIONS.find(item => item.key === key);
    if (!sat) return;
    const date = instant ?? useAppStore.getState().time;
    const preview = initialSession({ kind: 'satellite', key, name: sat.name }, date);
    if (instant) {
        preview.instant = instant.getTime();
        if (instant.getHours() >= 9 && instant.getHours() < 18) preview.period = 'day';
    }
    useTrack.setState({ preview });
}

export function goToSky(object: TrackTarget, date: Date, session?: DomeSession) {
    const store = useAppStore.getState();
    let target: SkyObject;
    if (object.kind === 'satellite') {
        const { ra, dec } = trackPoint(object, store.observer, [], date);
        // Punto de cámara en la hora congelada. El TLE no proporciona magnitud.
        target = { name: object.name, ra, dec, mag: Number.NaN, desc: 'Posición orbital estimada', color: '#bdfaff', kind: 'planet', symbol: '🛰' };
    } else if (object.kind === 'planet') {
        const body = resolveTrackedBody(object.name, date, store.observer, useCatalog.getState().solarSystemBodies);
        if (!body) return;
        target = body;
    } else target = { ...object };
    store.setIsLive(false);
    store.setTime(date);
    if (store.viewMode !== 'vault') store.setViewMode('vault');
    if (object.kind === 'satellite') {
        useAppStore.setState({ selectedObject: null, targetedObject: target, followOrientation: false, centerOnce: true });
    } else store.setTargetedObject(target, !store.settings.followTarget);
    store.setSidebarOpen(false);
    const previous = session ?? { ...initialSession(object, date), instant: date.getTime() };
    useTrack.setState(s => ({ preview: null, revision: s.revision + 1, previous }));
}

export function openTonightDome() {
    const { time, observer, selectedObject } = useAppStore.getState();
    const available = selectedObject && !GUIDE_POINT_PATTERN.test(selectedObject.name)
        && (selectedObject.kind !== 'planet' || isTrackedBody(selectedObject.name));
    const object = available ? selectedObject : resolveTrackedBody('Luna', time, observer, useCatalog.getState().solarSystemBodies);
    if (object) useTrack.setState({ preview: initialSession(object, time) });
}

export function SkyTrackButton({ object }: { object?: SkyObject | null }) {
    if (!object || GUIDE_POINT_PATTERN.test(object.name) || (object.kind === 'planet' && !isTrackedBody(object.name))) return null;
    return (
        <button type="button" aria-haspopup="dialog"
            onClick={() => useTrack.setState({ preview: initialSession(object, useAppStore.getState().time) })}
            className="mt-2 flex min-h-10 w-full items-center justify-center gap-2 rounded-xl border border-cyan-300/25 bg-cyan-300/8 px-3 text-[13px] font-semibold text-cyan-100 hover:bg-cyan-300/15 focus-visible:outline-2 focus-visible:outline-cyan-200">
            <Orbit size={16} aria-hidden /> Ver recorrido 3D
        </button>
    );
}

export function SkyTrackHost() {
    const preview = useTrack(s => s.preview);
    const previous = useTrack(s => s.previous);
    const live = useAppStore(s => s.isLive);
    const showSeconds = previous?.objects.some(o => o.kind === 'satellite');
    const date = useAppStore(s => showSeconds ? s.time : s.timeMinute);
    if (preview) return <ExteriorDome initial={preview} onCancel={closePreview} onConfirm={goToSky} />;
    if (!previous || live) return null;
    return (
        <div className="pointer-events-auto fixed top-[calc(4.5rem+env(safe-area-inset-top))] left-1/2 z-[79] flex max-w-[96vw] -translate-x-1/2 items-center rounded-full border border-amber-200/30 bg-[#101927]/95 px-1 text-xs whitespace-nowrap text-amber-100 shadow-lg">
            <button type="button" onClick={() => useTrack.setState({ preview: previous })} aria-label="Volver a la bóveda exterior"
                className="flex min-h-11 items-center gap-1.5 rounded-full px-3 hover:bg-white/10">
                <Orbit size={16}/> Bóveda
                <span className="hidden sm:inline">· Simulación</span>
                {date.toLocaleString('es-ES', { day: 'numeric', month: 'short' })}
            </button>
            <button type="button" onClick={goLive} aria-label="Volver a la hora actual" className="flex min-h-11 items-center gap-2 pr-3 font-semibold text-white">
                <span className="border-r border-white/25 pr-3 font-mono text-amber-200">{date.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit', ...(showSeconds && { second: '2-digit' }) })}</span>
                <Radio size={14} /> Ahora
            </button>
        </div>
    );
}
