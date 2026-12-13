'use client';

import { useEffect, useMemo } from 'react';
import { create } from 'zustand';
import { useAppStore } from '@/stores/useAppStore';
import { terrainHorizonRef } from '@/lib/skyRefs';
import type { HorizonBand, HorizonPoint } from '@/lib/astronomy/horizonProfile';

interface Terrain {
    key: string;
    status: 'loading' | 'ready' | 'unavailable';
    profile: HorizonPoint[];
    bands: HorizonBand[];
}

const empty: Terrain = { key: '', status: 'loading', profile: [], bands: [] };
const useProfile = create<Terrain>(() => empty);

function observerKey({ lat, lon }: { lat: number; lon: number }) {
    return new URLSearchParams({ lat: lat.toFixed(3), lon: lon.toFixed(3) }).toString();
}

function validProfile(points: HorizonPoint[]) {
    return Array.isArray(points) && points.length >= 3 && points.every((p, i) =>
        p && Number.isFinite(p.azimuth) && p.azimuth >= 0 && p.azimuth < 360 &&
        (i === 0 ? p.azimuth === 0 : p.azimuth > points[i - 1].azimuth) &&
        Number.isFinite(p.altitude) && p.altitude >= 0 && p.altitude <= 90);
}

// El visor y los paneles comparten una única petición, también al cambiar a cámara.
export function useTerrainLoader() {
    const observer = useAppStore(s => s.observer);
    const key = useMemo(() => observerKey(observer), [observer]);
    useEffect(() => {
        const controller = new AbortController();
        const publish = (terrain: Terrain) => {
            if (controller.signal.aborted) return;
            terrainHorizonRef.current = terrain.profile;
            useProfile.setState(terrain);
        };
        publish({ ...empty, key });
        const timer = setTimeout(async () => {
            try {
                const response = await fetch('/api/horizon-profile?' + key, { signal: controller.signal });
                if (!response.ok) throw new Error('Relieve no disponible');
                const { profile, bands } = await response.json() as Pick<Terrain, 'profile' | 'bands'>;
                if (!validProfile(profile)) throw new Error('Perfil no válido');
                publish({ key, status: 'ready', profile,
                    bands: Array.isArray(bands) && bands.every(b => validProfile(b.profile)) ? bands : [] });
            } catch {
                publish({ ...empty, key, status: 'unavailable' });
            }
        }, 700);
        return () => { clearTimeout(timer); controller.abort(); terrainHorizonRef.current = []; };
    }, [key]);
}

export function useTerrain() {
    const observer = useAppStore(s => s.observer);
    const key = useMemo(() => observerKey(observer), [observer]);
    return useProfile(state => state.key === key ? state : empty);
}
