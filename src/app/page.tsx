'use client';

import { useEffect, useState } from 'react';
import { motion, AnimatePresence, MotionConfig } from 'framer-motion';
import { Clock, X, Camera as CameraIcon, LocateFixed } from 'lucide-react';
import { SkyTrackHost } from '@/components/panels/SkyTrack';
import SkyCanvas from '@/components/sky-map/SkyCanvas';
import Header from '@/components/panels/Header';
import SidePanel from '@/components/panels/SidePanel';
import AIAstronoma from '@/components/panels/AIAstronoma';
import TimeTravelControls from '@/components/panels/TimeTravelControls';
import ViewModeWidget from '@/components/panels/ViewModeWidget';
import SnapshotButton from '@/components/panels/SnapshotButton';
import DiagnosticsOverlay from '@/components/panels/DiagnosticsOverlay';
import SystemAlerts from '@/components/panels/SystemAlerts';
import MobileObjectSheet from '@/components/panels/MobileObjectSheet';
import DesktopObjectPeek from '@/components/panels/DesktopObjectPeek';
import Onboarding from '@/components/Onboarding';
import { useAppStore } from '@/stores/useAppStore';
import { useTerrainLoader } from '@/hooks/useTerrain';
import { useGeolocation } from '@/hooks/useGeolocation';
import { captureSkyCanvasRef } from '@/lib/skyRefs';
import BootScreen from '@/components/ui/BootScreen';
import { cn } from '@/lib/utils';

function detectQualityTier(): 'high' | 'medium' | 'low' {
  if (typeof window === 'undefined') return 'high';
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  const cores = navigator.hardwareConcurrency ?? 4;
  const isMobile = navigator.maxTouchPoints > 0 && window.innerWidth < 900;
  if ((memory !== undefined && memory < 2) || (isMobile && cores <= 4)) return 'low';
  if (isMobile || cores <= 4) return 'medium';
  return 'high';
}

/**
 * Barra de herramientas móvil (md:hidden).
 * Chip inferior-izquierdo que abre un tray con viaje temporal y captura.
 * El toggle AR (ViewModeWidget) vive en el lado derecho — este es su simétrico.
 */
function MobileToolbar({ onRequestLocation }: { onRequestLocation?: () => void }) {
  const [open, setOpen] = useState(false);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const sidebarOpen = useAppStore((state) => state.sidebarOpen);
  const selectedObject = useAppStore((state) => state.selectedObject);
  const geolocation = useAppStore((state) => state.geolocation);

  if (sidebarOpen || selectedObject) return null;

  const takeSnapshot = () => {
    setCaptureError(null);
    try {
      const url = captureSkyCanvasRef.current?.() ?? document.querySelector('canvas')?.toDataURL('image/png') ?? '';
      if (!url || !url.startsWith('data:image/png;base64,') || url.length <= 64) {
        throw new Error('empty');
      }
      const a = document.createElement('a');
      a.href = url;
      a.download = `cosmos-${Date.now()}.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setOpen(false);
    } catch {
      setCaptureError('No se pudo capturar la imagen del cielo.');
    }
  };

  return (
    <div className="md:hidden">
      {/* Collapsed chip — bottom-left, symmetric to ViewModeWidget chip on the right */}
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label="Herramientas"
        aria-expanded={open ? 'true' : 'false'}
        className={cn(
          'fixed bottom-20 left-4 z-[80] flex min-h-11 items-center gap-2 px-4 py-2 rounded-full border glass-blur-heavy shadow-xl transition-all active:scale-95 pointer-events-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          open
            ? 'bg-blue-600/20 border-blue-500/40 text-blue-200'
            : 'bg-black/70 border-white/15 text-white/75'
        )}
      >
        <Clock className="w-3.5 h-3.5" />
        <span className="text-[11px] font-bold tracking-widest uppercase">Tiempo</span>
      </button>

      {/* Slide-up tray */}
      <AnimatePresence>
        {open && (
          <motion.div
            key="mobile-tray"
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ type: 'spring', damping: 32, stiffness: 320 }}
            className="fixed inset-x-0 bottom-0 z-[85] bg-black/95 backdrop-blur-xl border-t border-white/10 rounded-t-2xl pointer-events-auto pb-[env(safe-area-inset-bottom,0px)]"
          >
            {/* Header row */}
            <div className="flex items-center justify-between px-5 pt-3 pb-2 border-b border-white/10">
              <span className="text-[11px] font-bold tracking-[0.2em] text-white/65 uppercase">
                Herramientas
              </span>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Cerrar herramientas"
                className="flex h-11 w-11 items-center justify-center rounded-full text-white/70 hover:bg-white/10 hover:text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Embedded time travel controls */}
            <div className="px-4 pt-3 pb-2">
              <TimeTravelControls embedded />
            </div>

            {/* GPS access for narrow phones (<380 px) and mobile convenience */}
            {onRequestLocation && (
              <div className="px-4 pb-2">
                <button
                  type="button"
                  onClick={() => { onRequestLocation(); setOpen(false); }}
                  className={cn(
                    'flex min-h-11 items-center gap-2.5 w-full px-4 py-3 rounded-xl border text-[11px] font-bold tracking-[0.15em] uppercase transition-colors active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    geolocation.source === 'gps'
                      ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
                      : 'border-white/15 bg-white/5 text-white/80 hover:bg-white/10'
                  )}
                >
                  <LocateFixed className="w-4 h-4" />
                  {geolocation.source === 'gps' ? 'Actualizar ubicación GPS' : 'Activar ubicación GPS'}
                </button>
              </div>
            )}

            {/* Snapshot */}
            <div className="px-4 pb-5 space-y-2">
              {captureError && (
                <p role="alert" className="text-[11px] text-red-300 px-1">{captureError}</p>
              )}
              <button
                type="button"
                onClick={takeSnapshot}
                className="flex min-h-11 items-center gap-2.5 w-full px-4 py-3 rounded-xl border border-white/15 bg-white/5 text-white/80 text-[11px] font-bold tracking-[0.15em] uppercase hover:bg-white/10 transition-colors active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <CameraIcon className="w-4 h-4" />
                Descargar Polaroid (PNG)
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default function Home() {
  const isLive = useAppStore((state) => state.isLive);
  const nightMode = useAppStore((state) => state.settings.nightMode);
  const setDeviceQuality = useAppStore((state) => state.setDeviceQuality);
  useTerrainLoader();
  const { requestLocation } = useGeolocation();

  useEffect(() => {
    setDeviceQuality(detectQualityTier());
  }, [setDeviceQuality]);

  useEffect(() => {
    if (!isLive) return;
    const timer = setInterval(() => {
      useAppStore.getState().setTime(new Date());
    }, 1000);
    return () => clearInterval(timer);
  }, [isLive]);

  return (
    <MotionConfig reducedMotion="user">
    <main className={`flex flex-col h-dvh w-screen overflow-hidden bg-black font-sans selection:bg-blue-500/30 transition-all duration-700 ${nightMode ? 'night-mode-active' : ''}`}>
      <div className="z-10 flex flex-col h-full w-full pointer-events-none">
        <div className="pointer-events-auto">
          <Header onRequestLocation={requestLocation} />
        </div>

        <div className="flex flex-1 overflow-hidden relative">
          <div className="absolute inset-0 z-0 pointer-events-auto">
            <SkyCanvas />
          </div>

          <div className="flex-1 relative min-w-0 pointer-events-none">
            {/* Desktop only: floating time controls + snapshot */}
            <div className="hidden md:block">
              <TimeTravelControls />
              <SnapshotButton />
            </div>

            {/* All screens: AR mode toggle — uses fixed positioning internally */}
            <ViewModeWidget />
          </div>

          <div className="pointer-events-auto">
            <SidePanel />
          </div>

          <DiagnosticsOverlay />
          <SystemAlerts />
        </div>
      </div>

      {/* Mobile-only tools tray (time travel + GPS + snapshot) */}
      <MobileToolbar onRequestLocation={requestLocation} />
      <MobileObjectSheet />
      <DesktopObjectPeek />
      <SkyTrackHost />

      <AIAstronoma />
      <Onboarding />

      <BootScreen />
    </main>
    </MotionConfig>
  );
}
