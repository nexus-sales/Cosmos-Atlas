'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from 'zustand';
import { useTerrain } from './useTerrain';
import { useAppStore } from '@/stores/useAppStore';
import { trackedComets } from '@/lib/astronomy/trackedBody';
import { loadSatelliteOrbit } from '@/lib/astronomy/satelliteTracks';
import { buildTrack, trackBounds, trackPoint, type DomeSession, type Period, type TrackTarget } from '@/lib/astronomy/domePlan';

export function useDome(initial: DomeSession) {
    const observer = useAppStore(s => s.observer);
    const { profile, status } = useTerrain();
    const [objects, setObjects] = useState(initial.objects);
    const [active, setActive] = useState(initial.active);
    const [day, setDay] = useState(initial.day);
    const [period, setPeriod] = useState(initial.period);
    const [instant, setInstant] = useState(initial.instant);
    const [requested, setPlaying] = useState(false);
    const [speed, setSpeed] = useState(1);
    const viewRef = useRef(initial.view);
    const [failures, setFailures] = useState<Record<string, string>>({});
    const [retry, setRetry] = useState(0);
    const comets = useStore(trackedComets);
    const pending = objects.flatMap(o => o.kind === 'satellite' && !o.orbit ? [o.key] : []).join(',');
    useEffect(() => {
        if (!pending) return;
        const controller = new AbortController();
        for (const key of pending.split(',')) {
            loadSatelliteOrbit(key, controller.signal).then(orbit => {
                if (!controller.signal.aborted) setObjects(list => list.map(o =>
                    o.kind === 'satellite' && o.key === key ? { ...o, orbit } : o));
            }).catch(error => {
                if (!controller.signal.aborted) setFailures(old => ({ ...old, [key]: error.message }));
            });
        }
        return () => controller.abort();
    }, [pending, retry]);

    const bounds = useMemo(() => trackBounds(day, period), [day, period]);
    const start = bounds.start.getTime();
    const end = bounds.end.getTime();
    const plans = useMemo(() => {
        const cache = new Map<number, number>();
        return objects.map(object => {
            if (object.kind === 'satellite' && !object.orbit) return { error: failures[object.key] ?? '', track: null };
            try {
                return { track: buildTrack(object, observer, profile, bounds, cache), error: '' };
            } catch (e) {
                return { error: e instanceof Error ? e.message : 'Recorrido no disponible.', track: null };
            }
        });
        // Una actualización de los elementos orbitales invalida los cálculos de cometas.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [objects, observer, profile, bounds, comets, failures]);
    const track = plans[active].track;
    // El reloj es común. Si una órbita exige segundos, cambiar el foco
    // al resto de los objetos debe conservar el instante exacto del paso.
    const unit = objects.some(o => o.kind === 'satellite') ? 1000 : 60000;
    const duration = (end - start) / unit;
    const offset = (ms: number) => Math.round((ms - start) / unit);
    const elapsed = Math.max(0, Math.min(duration, offset(instant ?? track?.peak.time.getTime() ?? start)));
    const ms = start + elapsed * unit;
    const time = useMemo(() => new Date(ms), [ms]);
    const tracks = useMemo(() => plans.flatMap(({ track }, index) => {
        if (!track) return [];
        try {
            return [{ track, index, point: trackPoint(track.object, observer, profile, time) }];
        } catch { return []; }
    }), [plans, observer, profile, time]);
    const point = tracks.find(t => t.index === active)?.point;
    const playing = requested && ms < end && !!track;
    const seek = (value: number) => {
        setPlaying(false);
        setInstant(value);
    };
    const toggle = () => {
        if (!playing) setInstant(ms >= end ? start : ms);
        setPlaying(!playing);
    };
    useEffect(() => {
        if (!playing || !track) return;
        const timer = window.setInterval(() => {
            setInstant(value => Math.min(end, (value ?? start) + unit * speed));
        }, 100);
        const pause = () => { if (document.hidden) setPlaying(false); };
        document.addEventListener('visibilitychange', pause);
        return () => { clearInterval(timer); document.removeEventListener('visibilitychange', pause); };
    }, [playing, speed, end, start, unit, track]);

    const range = (nextDay: string, nextPeriod: Period) => {
        if (!nextDay || nextDay < '1000-01-01' || nextDay > '9999-12-30' || !Number.isFinite(new Date(nextDay + 'T12:00:00').getTime())) return;
        setPlaying(false);
        setInstant(undefined);
        setDay(nextDay);
        setPeriod(nextPeriod);
    };
    const select = (i: number) => {
        seek(ms);
        setActive(i);
    };
    const add = (object: TrackTarget) => {
        if (objects.length >= 3) return;
        const next = [...objects, object];
        setObjects(next);
        select(next.length - 1);
    };
    const remove = (i: number) => {
        if (objects.length === 1) return;
        setObjects(objects.filter((_, n) => n !== i));
        select(i < active ? active - 1 : i === active ? 0 : active);
    };
    const session = (): DomeSession => ({ day, period, objects, active, instant: ms, view: viewRef.current });
    return { observer, profile, status, objects, active, day, period, time, point, tracks, track, playing, speed,
        viewRef, start, end, unit, duration, elapsed, range, toggle, setSpeed, seek, select, add, remove, session,
        error: plans[active].error || (track && !point ? 'Posición no disponible para esta hora.' : ''),
        reload: () => { setFailures({}); setRetry(n => n + 1); } };
}
