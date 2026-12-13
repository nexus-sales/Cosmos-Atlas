'use client';

import { isTrackedBody } from '@/lib/astronomy/trackedBody';
import { movingHorizontal } from '@/lib/astronomy/domePlan';
import { useTerrain } from './useTerrain';
import { sightLine } from '@/lib/astronomy/horizonProfile';
import { useMemo } from 'react';
import { useAppStore } from '@/stores/useAppStore';
import { getCelestialVisibility } from '@/lib/astronomy/celestialVisibility';

export function useCelestialVisibility(ra: number, dec: number, movingName?: string) {
    const time = useAppStore((state) => state.timeMinute);
    const observer = useAppStore((state) => state.observer);

    const coords = useMemo(() => {
        if (movingName && isTrackedBody(movingName)) {
            const position = movingHorizontal(movingName, observer, time);
            return { ...position, eventsLabel: 'Consulta el recorrido 3D' };
        }
        return { ...getCelestialVisibility(ra, dec, observer, time), ra, dec };
    }, [ra, dec, observer, time, movingName]);

    const { profile } = useTerrain();
    return { ...coords, sight: sightLine(coords.alt, coords.az, profile) };
}
