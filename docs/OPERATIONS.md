# Operación de Cosmos Atlas

## Destino

El repositorio publica `main` en `https://github.com/nexus-sales/Cosmos-Atlas.git`. Antes de desplegar o comercializar hay que confirmar si el entorno activo es **Dokploy + Traefik** (`Dockerfile`, `output: "standalone"`) o **Vercel** y desactivar cualquier despliegue duplicado.

## Variables obligatorias y recomendadas

- `OPENAI_API_KEY`: necesaria solo para respuestas remotas del Astrónomo IA.
- `OPENAI_MODEL`: modelo principal (`gpt-6-luna` por defecto; los modelos retirados como `gpt-4.1-mini` se descartan con aviso).
- `OPENAI_DAILY_REQUEST_CAP`: tope global diario de peticiones a OpenAI desde la app (por defecto `1000`). Complementa —no sustituye— el límite duro mensual en el panel de OpenAI.
- `NEXT_PUBLIC_SUPABASE_URL` y `NEXT_PUBLIC_SUPABASE_ANON_KEY`: catálogo enriquecido.
- `UPSTASH_REDIS_REST_URL` y `UPSTASH_REDIS_REST_TOKEN`: recomendadas para rate limit y cuota diaria compartidos entre instancias. Sin ellas se usa un `Map` en memoria con poda automática y cota máxima (`10.000` claves).
- `RATE_LIMIT_SALT`: sal opcional para el hash SHA-256 de las claves de rate limit en Upstash (evita guardar IPs en claro).
- `TRUST_X_REAL_IP`: mantener en `0` salvo que el proxy inverso (p. ej. Traefik) garantice eliminar/sobrescribir `X-Real-IP` entrante.

No se deben guardar valores reales en GitHub. Se configuran en el gestor de secretos del hosting y, para CI si fueran necesarios, como GitHub Actions Secrets (`SUPABASE_ANON_KEY` para `supabase-keepalive.yml`).

## Monitorización

- `GET /api/health`: comprueba que la aplicación responde (`{ status, version, timestamp }`, sin exponer configuración interna).
- `GET /api/health?deep=1`: comprueba CelesTrak, CDS Sesame, JPL y Open-Meteo. Se limita por IP y conserva el resultado cinco minutos.
- Un monitor externo debe consultar `/api/health` cada cinco minutos y `/api/health?deep=1` cada quince minutos. Se considera caída un HTTP 5xx; HTTP 207 significa aplicación operativa con algún proveedor degradado.
- Las respuestas TLE incluyen `X-Astronomy-Source`, útil para saber si se empleó proveedor o caché.

## Publicación

1. `npm ci`
2. `npx tsc --noEmit`
3. `npm run lint`
4. `npm run test`
5. `npm run build`
6. Comprobar `/api/health` y una navegación instalada como PWA.

La PWA elimina precachés obsoletos y usa nombres de caché versionados para catálogos y TLE. Al cambiar el formato de un catálogo, se debe incrementar otra vez el sufijo de su caché y la versión `?v=` del fetch.

## Despliegue en Dokploy

1. Application → Provider GitHub, rama `main`, Build Type **Dockerfile** (ruta `./Dockerfile`).
2. Variables de entorno (pestaña Environment) y, **además, como Build Args** (las `NEXT_PUBLIC_*` se incrustan en el bundle durante el build, si solo están en runtime llegan vacías):
   `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
   Solo runtime: `OPENAI_API_KEY`, `OPENAI_MODEL`, `OPENAI_DAILY_REQUEST_CAP`, `UPSTASH_REDIS_REST_URL`/`TOKEN`, `RATE_LIMIT_SALT`, `TRUST_X_REAL_IP`.
3. Dominio: puerto del contenedor `3000`, HTTPS con Let's Encrypt.
4. Healthcheck: `GET /api/health` (el Dockerfile ya lo define).
5. Rate limit: detrás de Traefik se usa el último salto de `x-forwarded-for` (o `x-real-ip` solo si `TRUST_X_REAL_IP=1` y Traefik la sobrescribe). No expongas el contenedor sin el proxy.
6. Supabase sigue siendo externo; `supabase-keepalive.yml` usa la clave `SUPABASE_ANON_KEY` (mínimo privilegio para `SELECT` en `planets_cos`).
7. Cuando el dominio apunte al hosting definitivo, desactiva cualquier proyecto duplicado anterior.
