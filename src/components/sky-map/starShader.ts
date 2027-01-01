/**
 * Shaders estelares compartidos para Stars, HipparcosStars y GaiaStars.
 * - Blending aditivo en espacio lineal con valores HDR (>1.0 en estrellas brillantes)
 *   para que el Bloom selectivo de TelescopeEffect genere halos ópticos reales.
 * - Extinción atmosférica y enrojecimiento espectral cerca del horizonte.
 * - Centelleo (scintillation) realista dependiente de la masa de aire y del FOV.
 * - Escalado correcto por pixelRatio y recorte seguro de gl_PointSize.
 * - Filtro rojo auténtico en uNightMode.
 */

export const STAR_VERTEX_SHADER = `
  attribute float size;
  attribute vec3 color;
  attribute float distanceFactor;

  varying vec3 vColor;
  varying float vBrightness;
  varying float vSize;
  varying float vAirmass;

  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uTwinkleScale;
  uniform float uFovScale;

  void main() {
    vColor = color;
    vSize = size;

    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    float lenW = max(0.001, length(worldPosition.xyz));
    float altitude = worldPosition.y / lenW;

    // Masa de aire (Kasten-Young suavizada, evita saltos bruscos bajo 5°)
    float airmass = 1.0 / max(0.09, max(0.0, altitude) + 0.035);
    vAirmass = airmass;

    float depthFactor = 1.0 - distanceFactor * 0.22;

    // Centelleo físico: mínimo en el cénit, más visible a baja altura,
    // se calma al ampliar con telescopio (uTwinkleScale).
    float twinkleSpeed = 2.2 + min(airmass, 8.0) * 0.35;
    float twinkleAmp = clamp((0.03 + max(0.0, airmass - 1.0) * 0.045) * uTwinkleScale, 0.0, 0.32);
    float phase = dot(position, vec3(0.731, 1.193, 0.517));
    float noise = sin(uTime * twinkleSpeed + phase * 11.0) * 0.6
                + sin(uTime * twinkleSpeed * 0.67 + phase * 19.0) * 0.4;

    // Extinción atmosférica (k ≈ 0.24 mag/airmass)
    float extinction = altitude >= -0.02 ? exp(-0.24 * max(0.0, airmass - 1.0)) : 0.0;
    vBrightness = depthFactor * (1.0 + twinkleAmp * noise) * extinction;

    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    float distScale = 95.0 / max(1.0, -mvPosition.z);
    float rawSize = size * 2.1 * uPixelRatio * uFovScale * distScale;
    gl_PointSize = clamp(rawSize, 1.4 * uPixelRatio, 42.0 * uPixelRatio);
    gl_Position = projectionMatrix * mvPosition;
  }
`;

export const STAR_FRAGMENT_SHADER = `
  varying vec3 vColor;
  varying float vBrightness;
  varying float vSize;
  varying float vAirmass;

  uniform bool uNightMode;
  uniform float uDayDim;
  uniform float uHdrBoost;
  uniform float uSpikeStrength;

  void main() {
    float r = distance(gl_PointCoord, vec2(0.5));
    if (r > 0.5) discard;

    // Enrojecimiento atmosférico cerca del horizonte (dispersión azul)
    float redShift = clamp((vAirmass - 1.6) / 6.5, 0.0, 1.0);
    vec3 extinctionTint = mix(vec3(1.0), vec3(1.0, 0.72, 0.46), redShift * 0.65);
    vec3 baseColor = vColor * extinctionTint;

    if (uNightMode) {
      float lum = dot(baseColor, vec3(0.299, 0.587, 0.114));
      baseColor = vec3(lum * 1.75, 0.0, 0.0);
    }

    // PSF gaussiano + halo difuso (más natural que recorte lineal)
    float core = exp(-r * r * 54.0);
    float halo = exp(-r * 9.5) * 0.36;

    // Spikes de difracción muy sutiles solo en estrellas excepcionalmente brillantes
    vec2 c = gl_PointCoord - vec2(0.5);
    float spikeX = exp(-abs(c.x) * 72.0) * exp(-abs(c.y) * 6.5);
    float spikeY = exp(-abs(c.y) * 72.0) * exp(-abs(c.x) * 6.5);
    float brightFactor = smoothstep(4.8, 8.2, vSize);
    float spikes = (spikeX + spikeY) * uSpikeStrength * brightFactor;

    float intensity = (core * 1.9 + halo * 1.25 + spikes) * vBrightness * uDayDim;
    // Núcleo blanco cálido HDR en estrellas brillantes (dispara Bloom selectivo)
    float hdr = 1.0 + brightFactor * uHdrBoost * core;
    vec3 finalColor = mix(baseColor, vec3(1.0, 0.99, 0.97), uNightMode ? 0.0 : core * 0.55) * intensity * hdr;

    // Bajo AdditiveBlending (SRC_ALPHA, ONE) alpha=1.0 evita cuadrar la luminosidad (intensity^2)
    gl_FragColor = vec4(finalColor, 1.0);
  }
`;
