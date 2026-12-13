'use client';

import { memo, useMemo, useRef, useState, type PointerEvent, type RefObject } from 'react';
import { Minus, Plus, RotateCcw } from 'lucide-react';
import { projectSky } from '@/lib/astronomy/skyProjection';
import { horizonAltitudeAtAzimuth, type HorizonPoint } from '@/lib/astronomy/horizonProfile';
import { equToHor } from '@/lib/astronomy/transforms';
import { palette, type DomeTrack, type TrackPoint } from '@/lib/astronomy/domePlan';
import type { Observer } from '@/types/celestial';
import { useCatalog } from '@/stores/useCatalogStore';

interface PlotProps {
    profile: HorizonPoint[];
    tracks: { index: number; track: DomeTrack; point: TrackPoint }[];
    active: number;
    viewRef: RefObject<typeof initial | undefined>;
    observer: Observer;
    point: TrackPoint;
}

const initial = { rotation: -41, tilt: 35, zoom: 1 };
const angles = Array.from({ length: 121 }, (_, i) => i * 3);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
type XY = { x: number; y: number };
const xy = ({ x, y }: XY) => x.toFixed(2) + ',' + y.toFixed(2);

const TrackCurve = memo(function TrackCurve({ track, view, color, current }: {
    track: DomeTrack; view: typeof initial; color: string; current: boolean;
}) {
    const { samples, object } = track;
    const orbit = object.kind === 'satellite';
    const radius = 240 * view.zoom;
    const segments: { clear: boolean; useful: boolean; points: string }[] = [];
    const marks: XY[] = [];
    let prev = '';
    let connected = false;
    for (let i = 0; i < samples.length; i++) {
        const sample = samples[i];
        // Las revoluciones bajo el horizonte ocultan la lectura de los pasos.
        if (orbit && !sample.clear && !samples[i - 1]?.clear && !samples[i + 1]?.clear) {
            connected = false;
            prev = '';
            continue;
        }
        const p = projectSky(sample.azimuth, sample.altitude, view.rotation, view.tilt);
        const point = { x: radius * p.x, y: radius * p.y };
        const value = xy(point);
        if (sample.clear && i % (orbit ? 6 : 12) === 0) marks.push(point);
        if (prev) {
            const clear = samples[i - 1].clear && sample.clear;
            const useful = samples[i - 1].useful && sample.useful;
            const last = segments.at(-1);
            if (!connected || !last || clear !== last.clear || useful !== last.useful) {
                segments.push({ clear, useful, points: prev + ' ' + value });
            } else last.points += ' ' + value;
            connected = true;
        }
        prev = value;
    }
    return <g data-track-path={object.name} opacity={current ? 1 : .79}>
        {segments.map((s, i) => <polyline key={i} points={s.points} fill="none" strokeLinecap="round" strokeLinejoin="round"
            stroke={color} strokeWidth={s.useful ? (current ? 5 : 3.5) : current ? 2.4 : 1.8}
            strokeOpacity={s.useful ? 1 : s.clear ? .65 : .46} strokeDasharray={s.clear ? undefined : '5 8'} />)}
        {marks.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r={current ? 3 : 2} fill={current ? '#edf9ff' : color} />)}
    </g>;
});

export function TrackPlot({ profile, tracks, active, observer, point, viewRef }: PlotProps) {
    const [view, setView] = useState(() => viewRef.current ?? initial);
    const touches = useRef(new Map<number, XY>());
    const stars = useCatalog(s => s.stars);
    const bright = useMemo(() => stars.filter(s => s.mag < 3.2), [stars]);
    const field = useMemo(() => bright.map(s => ({
        ...equToHor(s.ra, s.dec, observer.lat, observer.lon, point.time), mag: s.mag, color: s.color,
    })).filter(s => s.alt > horizonAltitudeAtAzimuth(profile, s.az)),
    [bright, observer, point.time, profile]);
    const radius = 240 * view.zoom;
    const project = (az: number, alt: number) => {
        const p = projectSky(az, alt, view.rotation, view.tilt);
        return { x: radius * p.x, y: radius * p.y, depth: p.depth };
    };
    const position = project(point.azimuth, point.altitude);
    const base = project(point.azimuth, 0);
    const circle = (alt: number) => angles.map(a => xy(project(a, alt))).join(' ');
    const terrain = angles.map(a => xy(project(a, horizonAltitudeAtAzimuth(profile, a)))).join(' ');
    const turn = (dx: number, dy: number, zoom = 1) => {
        const v = viewRef.current ?? view;
        viewRef.current = { rotation: (v.rotation + dx) % 360, tilt: clamp(v.tilt + dy, 9, 87), zoom: clamp(v.zoom * zoom, .75, 1.65) };
        setView(viewRef.current);
    };
    const drag = (e: PointerEvent<SVGSVGElement>) => {
        const old = touches.current.get(e.pointerId);
        if (!old) return;
        const next = { x: e.clientX, y: e.clientY };
        touches.current.set(e.pointerId, next);
        const other = [...touches.current.entries()].find(([id]) => id !== e.pointerId)?.[1];
        if (other) {
            const dist = (p: XY) => Math.hypot(p.x - other.x, p.y - other.y);
            if (dist(old) > 4) turn(0, 0, dist(next) / dist(old));
        } else turn((next.x - old.x) * .5, (old.y - next.y) * .35);
    };
    const release = (e: PointerEvent<SVGSVGElement>) => { touches.current.delete(e.pointerId); };

    return <div className="relative min-h-0 flex-1">
        <svg role="img" aria-label="Bóveda exterior. Arrastra para girar o usa las flechas." tabIndex={0}
            data-rotation={view.rotation} data-scale={view.zoom}
            className="absolute inset-0 h-full w-full cursor-grab touch-none select-none active:cursor-grabbing focus-visible:outline-2 focus-visible:outline-cyan-300"
            viewBox="-305 -280 610 560"
            onPointerDown={e => {
                e.currentTarget.setPointerCapture(e.pointerId);
                touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
            }}
            onPointerMove={drag} onPointerUp={release} onPointerCancel={release} onLostPointerCapture={release}
            onWheel={e => turn(0, 0, Math.exp(-clamp(e.deltaY, -160, 160) * .001))}
            onKeyDown={e => {
                if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
                e.preventDefault();
                turn(e.key === 'ArrowLeft' ? -10 : e.key === 'ArrowRight' ? 10 : 0,
                    e.key === 'ArrowUp' ? 5 : e.key === 'ArrowDown' ? -5 : 0);
            }}>
            <defs>
                <radialGradient id="vaultLight" cx=".40" cy=".35" r=".65">
                    <stop stopColor="#0d2946" stopOpacity=".15" />
                    <stop offset=".74" stopColor="#194675" stopOpacity=".38" />
                    <stop offset=".97" stopColor="#286e91" stopOpacity=".23" />
                    <stop offset="1" stopColor="#70e0ec" stopOpacity=".45" />
                </radialGradient>
                <radialGradient id="objectLight">
                    <stop stopColor="#ffdc8a" stopOpacity=".95" />
                    <stop offset="1" stopColor="#ffb24c" stopOpacity="0" />
                </radialGradient>
            </defs>
            <path d={`M ${-radius} 0 A ${radius} ${radius} 0 0 1 ${radius} 0 A ${radius} ${radius * Math.sin(view.tilt * Math.PI / 180)} 0 0 1 ${-radius} 0`}
                fill="url(#vaultLight)" stroke="#80c7ef" strokeOpacity=".42" />
            <g stroke="#86cbe6" strokeWidth=".85" strokeOpacity=".25" fill="none">
                {[15, 30, 45, 60, 75].map(h => <polyline key={h} points={circle(h)} />)}
                {Array.from({ length: 12 }, (_, i) => <polyline key={i} points={angles.slice(0, 31).map(h => xy(project(i * 30, h))).join(' ')} />)}
            </g>
            {field.map((s, i) => {
                const p = project(s.az, s.alt);
                return <circle key={i} cx={p.x} cy={p.y} r={Math.max(.7, 1.75 - s.mag * .31)}
                    opacity={p.depth > 0 ? .9 : .55} fill={s.color || '#cceaff'} />;
            })}
            <polygon points={circle(0)} fill="#0c2537" fillOpacity=".61" stroke="#6bacc4" strokeWidth="1.2" />
            {profile.length > 0 && <path d={'M' + terrain + ' L' + angles.slice().reverse().map(a => xy(project(a, 0))).join(' ') + ' Z'}
                fill="#e1a563" fillOpacity=".2" fillRule="evenodd" stroke="#ffc97a" strokeOpacity=".8" />}
            {tracks.map(({ index, track }) => <TrackCurve key={index} track={track} view={view} color={palette[index]} current={index === active} />)}
            {tracks.map(({ index, point: other, track }) => {
                if (index === active || (other.orbit && !other.clear)) return null;
                const p = project(other.azimuth, other.altitude);
                return <g key={index} transform={'translate(' + xy(p) + ')'}>
                    <title>{track.object.name}</title>
                    <circle r="8" fill={palette[index]} stroke="#081528" strokeWidth="2"/>
                    <circle r="13" stroke={palette[index]} fill="none" strokeWidth="1.5" />
                </g>;
            })}
            {['N','NE','E','SE','S','SO','O','NO'].map((name, i) => {
                const p = project(i * 45, 0);
                const x = p.x * 1.12, y = p.y * 1.12;
                if (Math.hypot(x - position.x, y - position.y) < 27) return null;
                return <g key={name}>
                    <line x2={p.x} y2={p.y} stroke="#bce3ff" strokeOpacity={i % 2 ? .11 : .32} strokeDasharray="3 5" />
                    <text x={x} y={y + 6} fontSize={i % 2 ? 16 : 21} fontWeight="600" textAnchor="middle"
                        fill={!i ? '#ffd58e' : i % 2 ? '#8aadc5' : '#f2faff'} stroke="#061323" strokeWidth={4} paintOrder="stroke">{name}</text>
                </g>;
            })}
            <circle r="7" stroke="#74e6ef" fill="#0a1c30" strokeWidth="2" /><circle r="3" fill="white" />
            {(!point.orbit || point.clear) && <g><path d={'M0,0 L' + xy(base) + ' L' + xy(position) + ' Z'} fill="#ffca72" fillOpacity=".07" stroke="#ffca72" strokeOpacity=".55" strokeDasharray="4 5" />
            <circle cx={base.x} cy={base.y} r="4" fill="#ffca72" />

            <g data-track-focus transform={'translate(' + xy(position) + ')'}>
                <circle r="28" fill="url(#objectLight)" /><circle r="12" fill="none" stroke="#ffdd96" strokeWidth="1.5" />
                <circle r="5" fill="#fff6d5" />
            </g></g>}
        </svg>
        <div className="absolute right-0 bottom-0 flex rounded-full border border-white/15 bg-slate-950/75 text-slate-200">
            <button type="button" className="grid size-10 place-items-center" aria-label="Reducir bóveda" onClick={() => turn(0,0,.9)}><Minus size={16}/></button>
            <button type="button" className="grid size-10 place-items-center" aria-label="Restablecer vista exterior" onClick={() => { viewRef.current = initial; setView(initial); }}><RotateCcw size={15}/></button>
            <button type="button" className="grid size-10 place-items-center" aria-label="Ampliar bóveda" onClick={() => turn(0,0,1.1)}><Plus size={16}/></button>
        </div>
    </div>;
}
