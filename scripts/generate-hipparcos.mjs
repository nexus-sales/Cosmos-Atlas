/**
 * generate-hipparcos.mjs
 * Descarga el catálogo Hipparcos (I/239/hip_main) desde VizieR TAP
 * y genera public/hipparcos.bin — 20 bytes por estrella (uint32 HIP + 4 floats: ra, dec, mag, bv)
 *
 * Uso: node scripts/generate-hipparcos.mjs
 * Requisito: Node 18+ (fetch nativo)
 */

import { writeFileSync, mkdirSync, readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __dir = dirname(fileURLToPath(import.meta.url));
const OUT_PATH = join(__dir, '..', 'public', 'hipparcos.bin');
const STARS_PATH = join(__dir, '..', 'src', 'data', 'stars.ts');
const MAG_LIMIT = 8.0;
const NAMED_STAR_MATCH_DEG = 0.035;

// VizieR ASU-TSV — catálogo Hipparcos I/239/hip_main
// Formato: tab-separated, columnas _RAJ2000 (deg), _DEJ2000 (deg), Vmag, B-V
const VIZIER_URL = 'https://vizier.cfa.harvard.edu/viz-bin/asu-tsv';
const params = new URLSearchParams({
    '-source': 'I/239/hip_main',
    '-out': 'HIP,_RAJ2000,_DEJ2000,Vmag,B-V',
    'Vmag': `<${MAG_LIMIT}`,
    '-out.max': '15000',
    '-sort': 'Vmag',
    '-oc.form': 'dec',
});

console.log(`Descargando Hipparcos (mag ≤ ${MAG_LIMIT}) desde VizieR...`);

let csv;
try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 90000);
    const res = await fetch(`${VIZIER_URL}?${params}`, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${res.statusText}`);
    csv = await res.text();
} catch (err) {
    console.error('Error al descargar:', err.message);
    process.exit(1);
}

// Parsear TSV — las líneas que empiezan con # son comentarios/metadatos
// Formato de datos: HIP  _RAJ2000  _DEJ2000  Vmag  B-V (separados por tab)
const allLines = csv.split('\n');
// Encontrar el índice de la línea de cabecera de columnas (la que tiene _RAJ2000)
const headerIdx = allLines.findIndex(l => !l.startsWith('#') && l.includes('_RAJ2000') && l.includes('_DEJ2000'));
if (headerIdx < 0) throw new Error('Missing Hipparcos coordinate columns');
const header = headerIdx >= 0 ? allLines[headerIdx] : '';
console.log('Header detectado:', header.trim().slice(0, 80));
// Las líneas de datos vienen después del header (saltar la línea de unidades y la de guiones)
// y no empiezan con #
const dataLines = allLines
    .slice(headerIdx + 1)
    .filter(l => l.trim() && !l.startsWith('#') && !l.startsWith('-') && !l.includes('deg') && !l.includes('mag'));
console.log(`Líneas recibidas: ${dataLines.length}`);

const stars = [];
let skipped = 0;
let skippedNamed = 0;

function angularDistanceDeg(aRa, aDec, bRa, bDec) {
    const toRad = Math.PI / 180;
    const ra1 = aRa * toRad;
    const dec1 = aDec * toRad;
    const ra2 = bRa * toRad;
    const dec2 = bDec * toRad;
    const cosD = Math.sin(dec1) * Math.sin(dec2)
        + Math.cos(dec1) * Math.cos(dec2) * Math.cos(ra1 - ra2);
    return Math.acos(Math.max(-1, Math.min(1, cosD))) / toRad;
}

function loadNamedStarCoordinates() {
    try {
        const source = readFileSync(STARS_PATH, 'utf8');
        return [...source.matchAll(/ra:\s*(-?\d+(?:\.\d+)?),\s*dec:\s*(-?\d+(?:\.\d+)?)/g)]
            .map((match) => ({ ra: Number(match[1]), dec: Number(match[2]) }))
            .filter((star) => Number.isFinite(star.ra) && Number.isFinite(star.dec));
    } catch (err) {
        console.warn('No se pudo leer stars.ts para filtrar duplicados:', err.message);
        return [];
    }
}

const namedStars = loadNamedStarCoordinates();
console.log(`Filtro de estrellas nombradas: ${namedStars.length} coordenadas`);

for (const line of dataLines) {
    // TSV: HIP   _RAJ2000   _DEJ2000   Vmag   B-V (separados por tabulador o espacios múltiples)
    const parts = line.trim().split(/\s+/);
    if (parts.length < 5) { skipped++; continue; }

    const raDeg  = parseFloat(parts[1]);
    const decDeg = parseFloat(parts[2]);
    const vmag   = parseFloat(parts[3]);
    const bv     = parseFloat(parts[4]);

    if (!Number.isFinite(raDeg) || raDeg < 0 || raDeg >= 360 || !Number.isFinite(decDeg) || Math.abs(decDeg) > 90 || !Number.isFinite(vmag)) { skipped++; continue; }

    // _RAJ2000 and _DEJ2000 are already in degrees.
    const bvSafe = isNaN(bv) ? 0.5 : Math.max(-0.5, Math.min(2.5, bv));

    const duplicatesNamedStar = namedStars.some((star) =>
        angularDistanceDeg(raDeg, decDeg, star.ra, star.dec) <= NAMED_STAR_MATCH_DEG
    );
    if (duplicatesNamedStar) { skippedNamed++; continue; }

    const hip = parseInt(parts[0], 10);
    if (!Number.isFinite(hip)) { skipped++; continue; }
    stars.push([hip, raDeg, decDeg, vmag, bvSafe]);
}

console.log(`Estrellas válidas: ${stars.length}  |  Omitidas: ${skipped}`);

console.log(`Duplicadas Stars.ts filtradas: ${skippedNamed}`);

if (stars.length === 0) {
    console.error('No se obtuvieron estrellas. Abortando.');
    process.exit(1);
}

// ── Formato binario ─────────────────────────────────────────────────────────
// Header  : 4 bytes — uint32LE: número de estrellas
// Por star: 20 bytes — uint32 HIP + 4× float32LE: [ra, dec, mag, bv]
// Total   : 4 + N*20 bytes

const buf = Buffer.alloc(4 + stars.length * 20);
buf.writeUInt32LE(stars.length, 0);

for (let i = 0; i < stars.length; i++) {
    const off = 4 + i * 20;
    buf.writeUInt32LE(stars[i][0], off);       // HIP
    buf.writeFloatLE(stars[i][1], off + 4);    // ra  (deg)
    buf.writeFloatLE(stars[i][2], off + 8);    // dec (deg)
    buf.writeFloatLE(stars[i][3], off + 12);   // mag
    buf.writeFloatLE(stars[i][4], off + 16);   // bv
}

mkdirSync(dirname(OUT_PATH), { recursive: true });
writeFileSync(OUT_PATH, buf);

const kb = (buf.length / 1024).toFixed(1);
console.log(`\n✓ Generado: ${OUT_PATH}`);
console.log(`  Estrellas: ${stars.length.toLocaleString()}`);
console.log(`  Tamaño   : ${kb} KB`);
console.log(`  Rango mag: ${stars[0][3].toFixed(2)} → ${stars[stars.length-1][3].toFixed(2)}`);
console.log('\nListo. Reinicia el servidor de desarrollo.');
