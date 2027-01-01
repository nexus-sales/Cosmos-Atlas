'use client';

import { useMemo } from 'react';
import { useAppStore } from '@/stores/useAppStore';
import {
    Bloom,
    ChromaticAberration,
    EffectComposer,
    ToneMapping,
    Vignette,
} from '@react-three/postprocessing';
import { ToneMappingMode } from 'postprocessing';
import * as THREE from 'three';

/**
 * TelescopeEffect: Post-procesado HDR calibrado para estrellas/planetas brillantes
 * y óptica sutil de ocular cuando telescopeMode está activo.
 */
export default function TelescopeEffect() {
    const telescopeMode = useAppStore((s) => s.settings.telescopeMode);
    const viewMode = useAppStore((s) => s.viewMode);
    const deviceQuality = useAppStore((s) => s.deviceQuality);
    const caOffset = useMemo(() => new THREE.Vector2(0.0003, 0.0003), []);

    // Omitir post-procesado pesado en gama baja o sobre vídeo AR en directo
    if (deviceQuality === 'low' || viewMode === 'camera') return null;

    return (
        <EffectComposer
            enableNormalPass={false}
            multisampling={deviceQuality === 'high' ? 4 : 0}
        >
            {/* Bloom HDR calibrado: se activa sobre estrellas brillantes, planetas y Sol */}
            <Bloom
                intensity={0.28}
                luminanceThreshold={0.95}
                mipmapBlur
                radius={0.45}
            />
            {telescopeMode ? (
                <ChromaticAberration offset={caOffset} />
            ) : (
                <></>
            )}
            {telescopeMode ? (
                <Vignette eskil={false} offset={0.2} darkness={0.42} />
            ) : (
                <></>
            )}
            <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
        </EffectComposer>
    );
}
