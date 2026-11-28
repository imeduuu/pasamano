import { randomBytes } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { resolve } from 'node:path';
import { BrowserContext, expect, Page, test } from '@playwright/test';
import {
  createApiContext,
  createPublishedListing,
  createSeller,
  createVerifiedAccount,
  loginThroughUi,
  putCartItem,
} from './support/api-fixtures';

const SCREENSHOT_DIRECTORY = resolve(process.cwd(), '..', 'docs', 'screenshots');
const FRONTEND_ORIGIN = new URL(process.env['E2E_BASE_URL'] ?? 'http://localhost:4200').origin;
const ADMIN_EMAIL = process.env['SCREENSHOT_ADMIN_EMAIL'];
const ADMIN_PASSWORD = process.env['SCREENSHOT_ADMIN_PASSWORD'];

function fetchLocalMinioImage(
  signedUrl: string,
): Promise<{ body: Buffer; contentType: string; status: number }> {
  const target = new URL(signedUrl);
  return new Promise((resolveResponse, reject) => {
    const request = httpRequest(
      {
        hostname: '127.0.0.1',
        port: target.port || 9000,
        path: `${target.pathname}${target.search}`,
        headers: { host: target.host },
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () =>
          resolveResponse({
            body: Buffer.concat(chunks),
            contentType:
              typeof response.headers['content-type'] === 'string'
                ? response.headers['content-type']
                : 'application/octet-stream',
            status: response.statusCode ?? 502,
          }),
        );
      },
    );
    request.on('error', reject);
    request.end();
  });
}

async function enableLocalMinioImages(context: BrowserContext, thumbnailUrl: string) {
  const signedThumbnail = new URL(thumbnailUrl);
  const frontendThumbnailPath = signedThumbnail.pathname.replace(
    /^\/listings\/listings\//,
    '/listings/',
  );
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === 'minio' && url.port === '9000') {
      const image = await fetchLocalMinioImage(url.href);
      if (image.status !== 200) {
        throw new Error(`MinIO respondió ${image.status} al cargar la imagen de captura.`);
      }
      await route.fulfill({
        status: image.status,
        contentType: image.contentType,
        body: image.body,
      });
      return;
    }

    if (url.origin === FRONTEND_ORIGIN && url.pathname === frontendThumbnailPath) {
      const image = await fetchLocalMinioImage(signedThumbnail.href);
      if (image.status !== 200) {
        throw new Error(`MinIO respondió ${image.status} al cargar la miniatura de búsqueda.`);
      }
      await route.fulfill({
        status: image.status,
        contentType: image.contentType,
        body: image.body,
      });
      return;
    }

    if (url.origin === FRONTEND_ORIGIN) {
      const response = await route.fetch();
      const headers = response.headers();
      const policy = headers['content-security-policy'];
      if (policy?.includes("img-src 'self'")) {
        headers['content-security-policy'] = policy.replace(
          "img-src 'self'",
          "img-src 'self' http://minio:9000",
        );
      }
      await route.fulfill({ response, headers });
      return;
    }

    await route.continue();
  });
}

async function loginAsAdmin(page: Page): Promise<void> {
  await page.goto('/ingresar');
  await page.getByLabel('Correo electrónico').fill(ADMIN_EMAIL!);
  await page.getByLabel('Contraseña').fill(ADMIN_PASSWORD!);
  await page.getByRole('main').getByRole('button', { name: 'Ingresar' }).click();
  await expect(page).toHaveURL(/\/perfil$/);
  await page.goto('/admin/categorias');
  await expect(page.getByRole('heading', { name: 'Administrar categorías' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Árbol de categorías' })).toBeVisible();
}

test('genera capturas de escritorio y móvil para las páginas principales de Trato', async ({
  browser,
  page,
}) => {
  test.setTimeout(180_000);
  if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
    throw new Error(
      'Configura SCREENSHOT_ADMIN_EMAIL y SCREENSHOT_ADMIN_PASSWORD para una cuenta local con rol ADMIN.',
    );
  }

  await loginAsAdmin(page);

  const api = await createApiContext();
  try {
    const runId = Date.now();
    const storeName = `Tienda de capturas ${runId.toString(36)}`;
    const seller = await createSeller(api, 'Vendedora de capturas', storeName);
    const buyer = await createVerifiedAccount(api, 'Compradora de capturas');

    const productImage = Buffer.from(
      await page.evaluate(() => {
        const canvas = document.createElement('canvas');
        canvas.width = 1200;
        canvas.height = 900;
        const context = canvas.getContext('2d');
        if (!context) throw new Error('No se pudo preparar la ilustración del producto.');

        const wall = context.createLinearGradient(0, 0, 1200, 900);
        wall.addColorStop(0, '#f5eee4');
        wall.addColorStop(1, '#e1d3c3');
        context.fillStyle = wall;
        context.fillRect(0, 0, 1200, 900);
        context.fillStyle = '#d7e4dc';
        context.beginPath();
        context.arc(930, 200, 190, 0, Math.PI * 2);
        context.fill();
        context.fillStyle = '#c9ad8f';
        context.fillRect(0, 670, 1200, 230);
        context.fillStyle = '#b88a5a';
        context.fillRect(430, 395, 350, 50);
        context.fillStyle = '#8b5e3c';
        context.fillRect(450, 445, 28, 230);
        context.fillRect(735, 445, 28, 230);
        context.fillRect(455, 590, 300, 35);
        context.fillRect(470, 625, 25, 115);
        context.fillRect(720, 625, 25, 115);
        context.fillStyle = '#557b68';
        context.beginPath();
        context.roundRect(452, 260, 310, 145, 32);
        context.fill();
        context.fillStyle = '#426654';
        context.beginPath();
        context.roundRect(425, 295, 45, 205, 20);
        context.roundRect(745, 295, 45, 205, 20);
        context.fill();
        context.fillStyle = '#fffaf2';
        context.font = '600 30px Arial, sans-serif';
        context.fillText('HOGAR  ·  MUEBLES', 74, 96);
        context.fillStyle = '#3e5548';
        context.font = '700 58px Arial, sans-serif';
        context.fillText('Diseño para', 74, 160);
        context.fillText('todos los días', 74, 226);
        return canvas.toDataURL('image/png').split(',')[1]!;
      }),
      'base64',
    );
    const searchToken = [...randomBytes(12)]
      .map((value) => String.fromCharCode(97 + (value % 26)))
      .join('');
    const title = `Silla nórdica de madera ${searchToken}`;
    const listing = await createPublishedListing(api, seller, {
      title,
      description:
        'Silla de madera de líneas simples y asiento cómodo. Una pieza versátil para renovar tu hogar.',
      price: 45_990,
      condition: 'USADO',
      image: productImage,
    });
    const listingResponse = await api.get(`/api/v1/listings/${listing.id}`);
    expect(listingResponse.ok(), await listingResponse.text()).toBeTruthy();
    const listingDetails = (await listingResponse.json()) as {
      images: { thumbnailUrl: string }[];
    };
    const thumbnailUrl = listingDetails.images[0]?.thumbnailUrl;
    if (!thumbnailUrl) {
      throw new Error('La publicación debe tener una miniatura para las capturas.');
    }

    await expect
      .poll(
        async () => {
          const response = await api.get('/api/v1/listings', {
            params: { q: title, page: '0' },
          });
          expect(response.ok(), await response.text()).toBeTruthy();
          const result = (await response.json()) as { results: { id: string }[] };
          return result.results.some((item) => item.id === listing.id);
        },
        { timeout: 20_000, message: 'La publicación debe aparecer en los resultados de búsqueda' },
      )
      .toBe(true);
    await putCartItem(api, buyer, listing.id, 1);
    await mkdir(SCREENSHOT_DIRECTORY, { recursive: true });

    for (const viewport of [
      { name: 'desktop', width: 1440, height: 1000 },
      { name: 'mobile', width: 360, height: 780 },
    ]) {
      const context = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        locale: 'es-CL',
        timezoneId: 'America/Santiago',
        colorScheme: 'light',
        reducedMotion: 'reduce',
      });
      await enableLocalMinioImages(context, thumbnailUrl);
      const screenshotPage = await context.newPage();
      const capture = async (name: string) => {
        await screenshotPage.screenshot({
          path: resolve(SCREENSHOT_DIRECTORY, `${name}-${viewport.name}.jpg`),
          type: 'jpeg',
          quality: 82,
          fullPage: true,
          animations: 'disabled',
        });
      };

      try {
        await screenshotPage.goto('/');
        await expect(screenshotPage.getByRole('heading', { level: 1 })).toBeVisible();
        await capture('inicio');

        const searchParams = new URLSearchParams({
          q: searchToken,
          minPrice: '10000',
          condition: 'USADO',
          sort: 'recent',
        });
        await screenshotPage.goto(`/buscar?${searchParams}`);
        if (viewport.name === 'mobile') {
          await screenshotPage.locator('[data-filter-toggle]').click();
        }
        const searchCard = screenshotPage.locator('.cards a.card').filter({ hasText: title });
        await expect(searchCard).toHaveCount(1);
        await searchCard.locator('img').evaluate((image: HTMLImageElement) => image.decode());
        await capture('busqueda-filtros');

        await screenshotPage.goto(`/producto/${listing.id}`);
        await expect(screenshotPage.getByRole('heading', { name: title })).toBeVisible();
        await screenshotPage
          .locator('[data-main-image]')
          .evaluate((image: HTMLImageElement) => image.decode());
        await capture('detalle');

        await screenshotPage.goto(`/vendedores/${listing.sellerId}`);
        await expect(screenshotPage.getByRole('heading', { name: storeName })).toBeVisible();
        await screenshotPage
          .locator('.cards a.card img')
          .evaluate((image: HTMLImageElement) => image.decode());
        await capture('perfil-vendedor');

        await loginThroughUi(screenshotPage, buyer.email);
        await screenshotPage.goto('/carrito');
        await expect(screenshotPage.getByRole('heading', { name: 'Tu carrito' })).toBeVisible();
        await expect(screenshotPage.getByText(title)).toBeVisible();
        await capture('carrito');
        await screenshotPage.getByRole('button', { name: 'Cerrar sesión' }).click();
        await expect(screenshotPage).toHaveURL(/\/$/);

        await loginThroughUi(screenshotPage, seller.email);
        await screenshotPage.goto('/publicar-producto');
        await expect(
          screenshotPage.getByRole('heading', { name: 'Publicar producto' }),
        ).toBeVisible();
        await screenshotPage.getByLabel('Título').fill('Lámpara de mesa de cerámica');
        await screenshotPage
          .getByLabel('Descripción')
          .fill('Lámpara artesanal en excelente estado, ideal para un rincón de lectura.');
        await screenshotPage.getByLabel('Precio (CLP)').fill('32990');
        await screenshotPage.getByLabel('Stock disponible').fill('2');
        await screenshotPage.getByLabel('Condición').selectOption('USADO');
        await screenshotPage.locator('#category-parent').selectOption({ index: 1 });
        await expect(screenshotPage.locator('#category option').nth(1)).toBeAttached();
        await screenshotPage.locator('#category').selectOption({ index: 1 });
        await screenshotPage.locator('#region').selectOption({ index: 1 });
        await expect(screenshotPage.locator('#commune option').nth(1)).toBeAttached();
        await screenshotPage.locator('#commune').selectOption({ index: 1 });
        await capture('publicar-producto');

        await screenshotPage.goto('/mis-publicaciones');
        await expect(
          screenshotPage.getByRole('heading', { name: 'Mis publicaciones' }),
        ).toBeVisible();
        await expect(screenshotPage.getByRole('row').filter({ hasText: title })).toBeVisible();
        await screenshotPage
          .getByRole('row')
          .filter({ hasText: title })
          .locator('img')
          .evaluate((image: HTMLImageElement) => image.decode());
        await capture('mis-publicaciones');
        await screenshotPage.getByRole('button', { name: 'Cerrar sesión' }).click();
        await expect(screenshotPage).toHaveURL(/\/$/);

        await loginAsAdmin(screenshotPage);
        await capture('administracion-categorias');
      } finally {
        await context.close();
      }
    }
  } finally {
    await api.dispose();
  }
});
