'use client';

import { useState, useMemo, useEffect } from 'react';
import { loadNGC, ngcToDSO, type NGCObject } from '@/lib/astronomy/ngc';
import { useCatalog } from '@/stores/useCatalogStore';
import { useStore } from 'zustand';
import { SOLAR_SYSTEM_EPHEMERIS } from '@/lib/solarSystem';
import { GUIDE_POINT_PATTERN } from '@/lib/astronomy/starIdentification';
import { bodyKey, trackedComets } from '@/lib/astronomy/trackedBody';
import { SATELLITE_OPTIONS } from '@/lib/astronomy/satelliteTracks';
import type { Star as StarType, DSO } from '@/types/celestial';

export type SearchResult = { name: string; desc?: string } & (
    | { resultType: 'star' | 'history'; object: StarType }
    | { resultType: 'dso'; object: DSO }
    | { resultType: 'body' }
    | { resultType: 'error' }
    | { resultType: 'satellite'; key: string }
);

const satelliteAliases: Record<string, string> = {
    iss: 'Estación Espacial Internacional', hubble: 'Telescopio espacial Hubble',
    tiangong: 'Estación espacial china', noaa18: 'NOAA-18',
};

function searchEntry(result: SearchResult, ...aliases: string[]) {
    return { result, keys: [result.name, ...aliases].map(bodyKey) };
}

export function useLocalSkySearch(query: string, suggest = false) {
    const [ngcObjects, setNgcObjects] = useState<NGCObject[]>([]);
    useEffect(() => {
        let active = true;
        void loadNGC().then(objects => { if (active) setNgcObjects(objects); });
        return () => { active = false; };
    }, []);
    const stars = useCatalog((state) => state.stars);
    const dsos = useCatalog((state) => state.dsos);
    const localDsos = useMemo(() => {
        const curatedIds = new Set(dsos.map(dso => dso.id.replace(/ /g, '').toLowerCase()));
        const additional = ngcObjects
            .filter(obj => obj.mag <= 10 && !curatedIds.has(obj.id.replace(/ /g, '').toLowerCase()))
            .map(ngcToDSO);
        return [...dsos, ...additional];
    }, [dsos, ngcObjects]);
    const comets = useStore(trackedComets);

    // Buscar por nombres y designaciones, conservando el objeto de catálogo original.
    // Calcular las efemérides solo al elegir el resultado, con el reloj de la app.
    const entries = useMemo(() => [
        ...SATELLITE_OPTIONS.map(({ key, name }) => searchEntry({
            resultType: 'satellite', key, name, desc: 'Satélite · Ver recorrido 3D',
        }, key, satelliteAliases[key] ?? '', 'satélite')),
        ...Object.entries(SOLAR_SYSTEM_EPHEMERIS).map(([name, body]) => searchEntry({
            resultType: 'body', name, desc: body.fallbackDesc,
        }, body.body)),
        ...comets.map(c => searchEntry({
            resultType: 'body', name: c.name, desc: 'Cometa · ' + c.designation,
        }, c.id, c.designation, 'cometa')),
        ...stars.filter(star => !GUIDE_POINT_PATTERN.test(star.name)).map(star => searchEntry({
            resultType: 'star', name: star.name, desc: star.desc || star.constellation, object: star,
        }, star.constellation, star.name === 'Sirius' ? 'Sirio' : '')),
        ...localDsos.map(dso => searchEntry({
            resultType: 'dso', name: dso.name, desc: dso.id + ' · ' + dso.desc, object: dso,
        }, dso.id)),
    ], [comets, stars, localDsos]);

    return useMemo<SearchResult[]>(() => {
        if (query.trim().length < 2) {
            if (!suggest) return [];
            const names = ['Luna', 'Júpiter', 'M31', 'M42', 'M45', 'Saturno', 'ISS', 'Sol', 'Vega', 'Halley'];
            return names.flatMap(name => {
                const found = entries.find(e => e.keys.includes(bodyKey(name)));
                return found ? [found.result] : [];
            });
        }
        const q = bodyKey(query);
        if (!q) return [];
        const matches = entries.flatMap(({ result, keys }) => {
            const rank = keys.includes(q) ? 0 : keys.some(k => k.startsWith(q)) ? 1 : keys.some(k => k.includes(q)) ? 2 : 3;
            return rank === 3 ? [] : [{ result, rank }];
        });
        const unique = new Map<string, SearchResult>();
        for (const { result } of matches.sort((a, b) => a.rank - b.rank)) {
            const key = bodyKey(result.resultType === 'dso' ? result.object.id : result.name);
            if (!unique.has(key)) unique.set(key, result);
            if (unique.size === 6) break;
        }
        return [...unique.values()];
    }, [entries, query, suggest]);
}
