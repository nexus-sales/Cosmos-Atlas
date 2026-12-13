import { expect, test, type Page } from '@playwright/test';

async function enterDomeSearch(page: Page, isMobile: boolean) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    sessionStorage.setItem('cosmos_booted', 'true');
    localStorage.setItem('cosmos-atlas-storage', JSON.stringify({
      state: { hasSeenOnboarding: true }, version: 4,
    }));
  });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /Continuar/ }).click({ timeout: 25_000 });
  await expect(page.getByRole('dialog', { name: 'Portada de Cosmos Atlas' })).toBeHidden();
  await expect(page.locator('[data-sky-viewport][data-zoom-ready="true"]')).toBeVisible();

  if (isMobile) await page.getByRole('button', { name: 'Buscar objeto', exact: true }).click();
}

test('bóveda exterior: comparar Luna y M31, reproducir y recuperar la sesión desde el cielo', async ({ page, isMobile }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await enterDomeSearch(page, isMobile);
  await page.locator('input[placeholder="Explorar el Cosmos..."]:visible').fill('Luna');
  await page.getByRole('button', { name: /^Luna\b/i }).first().click();
  if (isMobile) await page.getByRole('button', { name: 'Cerrar', exact: true }).click();
  await page.getByRole('button', { name: 'Ver recorrido 3D' }).first().click();

  const dome = page.getByRole('dialog', { name: /Luna|Andrómeda/i });
  const date = dome.getByLabel('Fecha del recorrido');
  const slider = dome.getByRole('slider', { name: 'Hora del recorrido' });
  const paths = dome.locator('svg g[data-track-path]');
  const checkWidth = async () => {
    await expect.poll(() => dome.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  };
  await expect(dome).toBeVisible({ timeout: 25_000 });
  await expect(paths).toHaveCount(1);
  const night = await date.inputValue() === '2026-12-17' ? '2026-12-18' : '2026-12-17';
  await date.fill(night);
  await expect(date).toHaveValue(night);
  await dome.getByRole('button', { name: 'Comparar' }).click();
  await dome.getByLabel('Buscar para comparar').fill('M31');
  await dome.getByRole('button', { name: /Andrómeda/i }).click();
  await expect(paths).toHaveCount(2);
  await checkWidth();

  await dome.getByRole('button', { name: 'Seleccionar Luna' }).click();
  await expect(dome.getByRole('heading', { name: 'Luna' })).toBeVisible();
  await slider.press('Home');
  await expect(slider).toHaveValue('0');
  const play = dome.getByRole('button', { name: 'Reproducir recorrido' });
  await play.click();
  await expect.poll(async () => Number(await slider.inputValue())).toBeGreaterThan(0);
  await dome.getByRole('button', { name: 'Pausar recorrido' }).click();
  await expect(play).toBeVisible();
  const paused = await slider.inputValue();
  await dome.getByRole('button', { name: 'Seleccionar Galaxia de Andrómeda' }).click();
  const andromeda = dome.getByRole('heading', { name: /Andrómeda/ });
  await expect(andromeda).toBeVisible();
  await expect(slider).toHaveValue(paused);
  await checkWidth();
  await dome.getByRole('button', { name: /Ver en el cielo a las/ }).click();
  await expect(dome).toBeHidden();
  await page.getByRole('button', { name: 'Volver a la bóveda exterior' }).click();

  await expect(andromeda).toBeVisible();
  await expect(paths).toHaveCount(2);
  await expect(date).toHaveValue(night);
  await expect(slider).toHaveValue(paused);
  await expect(play).toBeVisible();
  await checkWidth();
  await dome.getByRole('button', { name: 'Cerrar recorrido' }).click();
  await page.getByRole('button', { name: 'Volver a la hora actual' }).click();
  expect(errors).toEqual([]);
});

test('ISS con registro histórico, límite de época y vuelta desde la simulación', async ({ page, isMobile }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  // La fuente externa no debe decidir el éxito de la prueba de interfaz.
  await page.clock.setFixedTime(new Date('2019-06-05T18:00:00Z'));
  await page.addInitScript(() => {
    const text = [
      'ISS',
      '1 25544U 98067A   19156.50900463  .00003075  00000-0  59442-4 0  9992',
      '2 25544  51.6433  59.2583 0008217  16.4489 347.6017 15.51174618173442',
    ].join('\n');
    const request = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.href);
      return url.pathname === '/api/tle/iss' ? Promise.resolve(new Response(text)) : request(input, init);
    };
  });
  await enterDomeSearch(page, isMobile);
  await page.locator('input[placeholder="Explorar el Cosmos..."]:visible').fill('ISS');
  await page.getByRole('button', { name: /^ISS\b/ }).first().click();
  const dome = page.getByRole('dialog', { name: /^(ISS|Galaxia de Andrómeda)$/ });
  await expect(dome.getByRole('heading', { name: 'ISS' })).toBeVisible({ timeout: 25_000 });
  await expect(dome.locator('g[data-track-path] polyline').first()).toBeVisible({ timeout: 25_000 });
  await expect(dome.getByText(/Órbita del/)).toBeVisible();
  const date = dome.getByLabel('Fecha del recorrido');
  await date.fill('2019-06-15');
  await expect(dome.getByText(/Órbita fuera de vigencia/)).toBeVisible();
  await expect(dome.getByRole('button', { name: /Ver en el cielo/ })).toHaveCount(0);
  await dome.getByRole('button', { name: 'Ver fecha orbital' }).click();
  await expect(date).toHaveValue('2019-06-05');
  await dome.getByRole('slider').press('Home');
  await dome.getByRole('slider').press('ArrowRight');
  const second = await dome.locator('output').innerText();
  expect(second).toBe('18:00:01');
  await dome.getByRole('button', { name: 'Comparar' }).click();
  await dome.getByLabel('Buscar para comparar').fill('M31');
  await dome.getByRole('button', { name: /Andrómeda/ }).click();
  await expect(dome.getByRole('heading', { name: 'Galaxia de Andrómeda' })).toBeVisible();
  await expect(dome.locator('output')).toHaveText(second);
  await dome.getByRole('button', { name: 'Seleccionar ISS' }).click();
  await expect(dome.getByRole('heading', { name: 'ISS' })).toBeVisible();
  await expect(dome.locator('output')).toHaveText(second);
  await dome.getByRole('button', { name: /Mejor hora|Sin franja favorable/ }).click();
  const current = await dome.locator('output').innerText();
  await dome.getByRole('button', { name: /Ver en el cielo a las/ }).click();
  await expect(page.getByRole('button', { name: 'Volver a la hora actual' })).toContainText(current);
  await page.getByRole('button', { name: 'Volver a la bóveda exterior' }).click();
  await expect(dome.locator('output')).toHaveText(current);
  expect(errors).toEqual([]);
});
