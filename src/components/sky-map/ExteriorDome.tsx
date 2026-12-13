'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, ChevronLeft, ChevronRight, Compass, Orbit, Pause, Play, Plus, RotateCcw, X } from 'lucide-react';
import { useAppStore } from '@/stores/useAppStore';
import { useDome } from '@/hooks/useDome';
import { localDate, palette, trackId, type DomeSession, type TrackTarget } from '@/lib/astronomy/domePlan';
import { compassPoint } from '@/lib/astronomy/skyProjection';
import { TrackPlot } from './TrackPlot';
import { ComparePicker } from './ComparePicker';

const clock = (time: Date, seconds = false) => time.toLocaleTimeString('es-ES', {
    hour: '2-digit', minute: '2-digit', ...(seconds && { second: '2-digit' }),
});
const dayLabel = (time: Date) => time.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' });
const toolbar = 'flex min-h-10 items-center rounded-full border border-sky-200/20 bg-slate-950/25 text-sm';
const icon = 'grid size-10 shrink-0 place-items-center rounded-full hover:bg-sky-200/10';

interface Props {
    initial: DomeSession;
    onConfirm: (object: TrackTarget, time: Date, session: DomeSession) => void;
    onCancel: () => void;
}

export default function ExteriorDome({ initial, onConfirm, onCancel }: Props) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [picker, setPicker] = useState(false);
    const nightMode = useAppStore(s => s.settings.nightMode);
    const d = useDome(initial);
    const { observer, objects, active, status, track, point, time, start, end, day, period } = d;
    const object = objects[active];
    const satellite = object.kind === 'satellite';
    const color = palette[active];
    const fmt = (date: Date) => clock(date, d.unit === 1000);
    const percent = (date: Date) => (date.getTime() - start) * 100 / (end - start);
    const best = track?.window;
    const confirm = () => {
        const node = dialog.current;
        if (!node || node.dataset.leaving) return;
        d.seek(time.getTime());
        const snapshot = d.session();
        const enter = () => { if (node.open) onConfirm(object, time, snapshot); };
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return enter();
        const marker = node.querySelector('[data-track-focus]')?.getBoundingClientRect();
        const rect = node.getBoundingClientRect();
        if (marker) node.style.transformOrigin = (marker.left + marker.width / 2 - rect.left) + 'px ' + (marker.top + marker.height / 2 - rect.top) + 'px';
        node.dataset.leaving = 'true';
        node.inert = true;
        const transition = node.animate([{ opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(1.15)' }],
            { duration: 240, easing: 'ease-in', fill: 'forwards' });
        transition.onfinish = enter;
    };
    const moveDate = (delta: number) => {
        const date = new Date(day + 'T12:00:00');
        date.setDate(date.getDate() + delta);
        d.range(localDate(date), period);
    };
    useEffect(() => {
        const node = dialog.current!;
        node.showModal();
        if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
            node.animate([{ opacity: 0, transform: 'scale(.97)' }, { opacity: 1, transform: 'scale(1)' }],
                { duration: 230, easing: 'ease-out' });
        }
        return () => node.close();
    }, []);

    return (
        <dialog ref={dialog} onCancel={e => { if (picker) { e.preventDefault(); setPicker(false); } else onCancel(); }}
            aria-labelledby="dome-object"
            className={'fixed m-auto h-dvh max-h-dvh w-screen max-w-none overflow-auto border-0 bg-[#061122] text-slate-100 backdrop:bg-black/80 backdrop:backdrop-blur-sm md:h-[min(94dvh,780px)] md:w-[min(96vw,1150px)] md:rounded-3xl md:border md:border-sky-200/20 ' + (nightMode ? 'night-mode-active' : '')}>
            <div inert={picker} className="flex h-full min-h-[750px] flex-col bg-[radial-gradient(ellipse_at_25%_30%,#102945,transparent_64%)] px-4 pt-[max(0.8rem,env(safe-area-inset-top))] pb-[max(0.9rem,env(safe-area-inset-bottom))] md:min-h-[640px] md:p-6">
                <header className="flex flex-wrap items-center gap-x-2 gap-y-2">
                    <div className="min-w-0 flex-1">
                        <p className="flex items-center gap-1.5 text-xs text-cyan-200"><Orbit size={15}/> Bóveda exterior
                            <span className="truncate text-slate-400">· {Math.abs(observer.lat).toFixed(2)}° {observer.lat < 0 ? 'S' : 'N'} · {Math.abs(observer.lon).toFixed(2)}° {observer.lon < 0 ? 'O' : 'E'}</span>
                        </p>
                        <h2 id="dome-object" title={object.name} className="mt-1 truncate font-display text-2xl font-semibold tracking-tight lg:text-3xl">{object.name}</h2>
                    </div>
                    <div className="order-3 flex w-full flex-wrap items-center justify-between gap-1 sm:justify-start sm:gap-3 lg:order-2 lg:w-auto">
                        <div className={toolbar}>
                            <button type="button" className={icon + ' max-sm:size-8 max-[380px]:size-7'} aria-label="Fecha anterior" onClick={() => moveDate(-1)}><ChevronLeft size={16}/></button>
                            <input type="date" aria-label="Fecha del recorrido" value={day} min="1000-01-01" max="9999-12-30"
                                className="min-w-0 bg-transparent text-[13px] tabular-nums [color-scheme:dark] max-sm:w-[110px] max-[380px]:w-[104px]"
                                onChange={e => { const val = e.target.value; if (val && e.target.validity.valid) d.range(val, period); }}/>
                            <button type="button" className={icon + ' max-sm:size-8 max-[380px]:size-7'} aria-label="Fecha siguiente" onClick={() => moveDate(1)}><ChevronRight size={16}/></button>
                        </div>
                        <button type="button" className={toolbar + ' px-2 text-xs hover:bg-white/10'} title="Cambiar periodo"
                            aria-label={period === 'night' ? 'Ver día completo' : 'Ver noche'}
                            onClick={() => d.range(day, period === 'night' ? 'day' : 'night')}>
                            {period === 'night' ? 'Noche' : 'Día'}
                        </button>
                        {objects.length < 3 && <button type="button" onClick={() => { d.seek(time.getTime()); setPicker(true); }}
                            className={toolbar + ' gap-1 border-cyan-200/40 px-2.5 text-xs max-[380px]:px-1 font-medium text-cyan-100 hover:bg-cyan-100/10 sm:px-4 sm:text-sm'}>
                            <Plus size={14}/> Comparar
                        </button>}
                    </div>
                    <button type="button" onClick={onCancel} aria-label="Cerrar recorrido" className={icon + ' order-2 border border-white/20 lg:order-3'}><X size={20}/></button>
                </header>
                {objects.length > 1 && <div className="mt-2 flex w-full gap-1.5 md:gap-3">
                    {objects.map((o, i) => <div key={trackId(o)} style={{ color: palette[i] }}
                        className={'flex min-w-0 flex-1 items-center border-b-2 md:max-w-[260px] ' + (active === i ? 'border-current bg-white/5' : 'border-transparent')}>
                        <button type="button" onClick={() => d.select(i)} aria-pressed={i === active} aria-label={'Seleccionar ' + o.name}
                            className="flex min-h-10 min-w-0 flex-1 items-center gap-1.5 pl-1.5 text-xs sm:pl-3 sm:text-sm">
                            <i className="size-2 shrink-0 rounded-full bg-current"/><span className="truncate">{'id' in o && objects.length === 3 ? o.id : o.name}</span>
                            <span className="ml-auto hidden text-xs tabular-nums text-slate-300 md:block">{d.tracks.find(t => t.index === i)?.point.altitude.toFixed(1) ?? '—'}°</span>
                        </button>
                        <button type="button" aria-label={'Quitar ' + o.name} className={icon + ' size-8 text-slate-300'} onClick={() => d.remove(i)}><X size={14}/></button>
                    </div>)}
                </div>}
                {track && point ? <div className="flex min-h-0 flex-1 flex-col md:flex-row md:gap-5">
                    <section className="flex min-h-[200px] flex-1 flex-col">
                        <TrackPlot profile={d.profile} tracks={d.tracks} active={active} observer={observer} point={point} viewRef={d.viewRef}/>
                        <div className="mt-1 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[11px] text-slate-300 md:text-xs">
                            <span className="flex items-center gap-1.5"><i className="w-5 border-t-2" style={{borderColor:color, opacity:.7}}/> Despejado</span>
                            <span className="flex items-center gap-1.5"><i className="w-5 border-t-4" style={{borderColor:color}}/> {object.name === 'Sol' ? 'Diurno' : 'Favorable'}</span>
                            {!satellite && <span className="flex items-center gap-1.5"><i className="w-5 border-t-2 border-dashed border-slate-400"/> Oculto</span>}
                        </div>
                        <p className="mt-3 hidden text-center text-xs text-slate-400 md:block">Arrastra para girar · Usa la rueda o dos dedos para ampliar</p>
                    </section>
                    <section className="mt-2 flex flex-col justify-center border-t border-sky-100/15 pt-2 md:mt-4 md:w-[min(43%,375px)] md:border-t-0 md:border-l md:pt-0 md:pl-5">
                        <div className="flex items-center gap-3">
                            <button type="button" className="grid size-11 shrink-0 place-items-center rounded-full bg-amber-100 text-slate-950 hover:bg-white"
                                onClick={d.toggle} aria-label={d.playing ? 'Pausar recorrido' : 'Reproducir recorrido'}>
                                {d.playing ? <Pause size={18} fill="currentColor"/> : <Play className="ml-0.5" size={18} fill="currentColor"/>}
                            </button>
                            <div className="min-w-0 flex-1">
                                <output htmlFor="dome-time" className={'font-display font-medium tracking-tight text-amber-100 tabular-nums ' + (d.unit === 1000 ? 'text-3xl max-[380px]:text-2xl' : 'text-4xl md:text-5xl')}>{fmt(time)}</output>
                                <span className="ml-1.5 text-xs text-slate-300">{dayLabel(time)}</span>
                            </div>
                            <button type="button" aria-label="Cambiar velocidad" onClick={() => d.setSpeed(d.speed === 1 ? 3 : d.speed === 3 ? 10 : 1)}
                                className="min-h-10 rounded-lg px-2 text-right text-xs text-slate-300 hover:bg-white/10">
                                <b className="block font-mono text-cyan-100">{d.speed * 10} {d.unit === 1000 ? 's' : 'min'}/s</b>Velocidad
                            </button>
                        </div>
                        <div className="relative mt-1.5">
                            <div aria-hidden className="absolute inset-x-1 top-1/2 h-1 -translate-y-1/2 rounded bg-slate-600">
                                {best && <div className="absolute h-full min-w-px rounded" style={{background:color, left:percent(best.start)+'%', width:(percent(best.end)-percent(best.start))+'%'}}/>}
                            </div>
                            <input type="range" min={0} max={d.duration} step={1} value={d.elapsed} id="dome-time"
                                aria-label="Hora del recorrido" aria-valuetext={dayLabel(time) + ' ' + fmt(time)}
                                onChange={e => d.seek(start + Number(e.target.value) * d.unit)}
                                className="relative block h-8 w-full cursor-pointer appearance-none bg-transparent accent-amber-200 [&::-webkit-slider-thumb]:size-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-amber-200" />
                        </div>
                        <div className="flex justify-between font-mono text-[11px] text-slate-400">
                            {[0,1,2,3].map(i => <span key={i}>{clock(new Date(start + (end - start) * i / 3))}</span>)}
                        </div>
                        <div className="mt-3 grid grid-cols-3 gap-2 text-xs text-slate-300 md:mt-5">
                            <div>Dirección<strong className="mt-1 flex items-center gap-1 text-lg text-white"><Compass size={17}/>{compassPoint(point.azimuth)}</strong></div>
                            <div>Acimut<strong className="mt-1 block text-lg text-white tabular-nums">{point.azimuth.toFixed(1)}°</strong></div>
                            <div>Altura<strong className="mt-1 block text-lg text-white tabular-nums">{point.altitude.toFixed(1)}°</strong></div>
                        </div>
                        <div className="mt-2 text-sm md:mt-4">
                            <p className={point.clear && status === 'ready' ? 'text-teal-200' : 'text-amber-200'}>
                                {point.label}{status === 'ready' ? ' · Cota ' + point.terrain.toFixed(1) + '°' : point.state === 'below' ? ' · Relieve sin comprobar' : ''}
                            </p>
                            {point.orbit && <p className="text-xs text-cyan-100">{point.orbit.sunlit ? 'Iluminado' : 'En sombra'} · {Math.round(point.orbit.range)} km · Órbita del {satellite && object.orbit ? dayLabel(object.orbit.epoch) : '—'}</p>}
                            <p className="mt-1 text-xs text-slate-300">{status === 'loading' ? 'Calculando relieve…' : status === 'ready' ? 'Relieve estimado. No incluye obstáculos cercanos' : 'Cálculo con horizonte plano'}</p>
                            <div className="mt-1 flex max-h-16 flex-wrap gap-x-4 overflow-auto text-xs text-sky-200">
                                {track.crossings.map(c => <button key={c.time.getTime()} type="button" className="min-h-8 underline underline-offset-4" onClick={() => d.seek(c.time.getTime())}>
                                    {c.clear ? 'Asoma' : 'Se oculta'} ≈ {fmt(c.time)}
                                </button>)}
                            </div>
                        </div>
                        {best ? (
                            <button type="button" className="mt-1.5 flex min-h-12 items-center justify-between gap-2 rounded-xl border border-white/15 bg-white/5 px-3 text-left text-xs hover:bg-white/10 md:mt-4"
                                style={{color}} onClick={() => d.seek(track.peak.time.getTime())}>
                                <span>{object.name === 'Sol' ? 'Altura máxima' : 'Mejor hora'} <b>{fmt(track.peak.time)}</b>
                                    <span className="block text-[11px] text-slate-300">{time >= best.start && time <= best.end ? 'En la franja' : 'Franja sugerida'} · {fmt(best.start)} a {fmt(best.end)}</span></span>
                                <RotateCcw size={15}/>
                            </button>
                        ) : <button type="button" className="mt-2 flex min-h-10 items-center justify-between text-left text-xs text-amber-100"
                            onClick={() => d.seek(track.peak.time.getTime())}>Sin franja favorable · Máximo {fmt(track.peak.time)} <RotateCcw size={15}/></button>}
                        <p className="mt-2 text-[11px] leading-relaxed text-slate-400 md:text-xs">{track.rule.label} Hora del dispositivo.
                            <span className="hidden md:inline"> Sin meteorología.</span>
                            {object.kind === 'planet' && object.symbol.startsWith('☄') && ' Órbita aproximada.'}
                        </p>
                        {object.name === 'Sol' && <p className="mt-1 text-xs text-amber-100">No mires directamente al Sol.</p>}
                        <button type="button" onClick={confirm}
                            className="mt-2 flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-cyan-100 px-4 font-semibold text-slate-950 hover:bg-white md:mt-4">
                            Ver en el cielo a las {fmt(time)} <ArrowUpRight size={18}/>
                        </button>
                    </section>
                </div> : <section className="m-auto max-w-sm space-y-4 text-center">
                    <Orbit size={48} className="mx-auto text-cyan-200"/>
                    <p role="status">{d.error || 'Consultando los datos orbitales de ' + object.name + '…'}</p>
                    {satellite && object.orbit && <p className="text-xs text-slate-300">Época orbital · {object.orbit.epoch.toLocaleString('es-ES')}</p>}
                    {d.error && satellite && <button type="button" className="rounded-full bg-cyan-100 px-5 py-3 text-slate-950"
                        onClick={() => object.orbit ? d.range(localDate(object.orbit!.epoch), period) : d.reload()}>{object.orbit ? 'Ver fecha orbital' : 'Reintentar'}</button>}
                </section>}
            </div>
            {picker && <ComparePicker time={time} observer={observer} objects={objects} onClose={() => setPicker(false)}
                onAdd={obj => { d.add(obj); setPicker(false); }}/>}
        </dialog>
    );
}
