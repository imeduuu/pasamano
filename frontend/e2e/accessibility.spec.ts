import AxeBuilder from '@axe-core/playwright';
import { expect, Page, test } from '@playwright/test';
import {
  createApiContext,
  createPublishedListing,
  createSeller,
  createVerifiedAccount,
  loginThroughUi,
  putCartItem,
} from './support/api-fixtures';

const WCAG_21_AA_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

let api: Awaited<ReturnType<typeof createApiContext>>;
let seller: Awaited<ReturnType<typeof createSeller>>;
let buyer: Awaited<ReturnType<typeof createVerifiedAccount>>;
let listing: Awaited<ReturnType<typeof createPublishedListing>>;

async function expectNoSeriousOrCriticalViolations(page: Page): Promise<void> {
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG_21_AA_TAGS).analyze();
  const relevantViolations = violations.filter(
    (violation) => violation.impact === 'serious' || violation.impact === 'critical',
  );

  expect(
    relevantViolations.map(({ id, impact, description, nodes }) => ({
      id,
      impact,
      description,
      nodes: nodes.map(({ target, failureSummary }) => ({ target, failureSummary })),
    })),
    'Violaciones WCAG 2.1 AA serious/critical (RNF-USA-02)',
  ).toEqual([]);
}

test.describe('Accesibilidad WCAG 2.1 AA (RNF-USA-02)', () => {
  test.beforeEach(({ browserName }) => {
    test.skip(
      browserName === 'firefox',
      'Firefox cierra el renderer al inyectar Axe en este entorno; la auditoría se ejecuta en Chromium y WebKit.',
    );
  });

  test.beforeAll(async () => {
    api = await createApiContext();
    seller = await createSeller(
      api,
      'Vendedor accesibilidad E2E',
      `Tienda accesibilidad ${Date.now()}`,
    );
    buyer = await createVerifiedAccount(api, 'Comprador accesibilidad E2E');
    listing = await createPublishedListing(api, seller, {
      title: `AccesibilidadE2E${Date.now()}`,
      description: 'Publicación de prueba para validar accesibilidad.',
      price: 12_000,
    });
    await expect
      .poll(
        async () => {
          const response = await api.get('/api/v1/listings', {
            params: { q: listing.title, page: '0' },
          });
          expect(response.ok(), await response.text()).toBeTruthy();
          const result = (await response.json()) as { results: { id: string }[] };
          return result.results.some((item) => item.id === listing.id);
        },
        { timeout: 20_000, message: 'La publicación debe aparecer en los resultados de búsqueda' },
      )
      .toBe(true);
    await putCartItem(api, buyer, listing.id, 1);
  });

  test.afterAll(async () => {
    if (api) await api.dispose();
  });

  test('inicio', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expectNoSeriousOrCriticalViolations(page);
  });

  test('búsqueda con resultados', async ({ page }) => {
    await page.goto(`/buscar?q=${listing.title}`);
    await expect(page.getByRole('link', { name: new RegExp(listing.title) })).toBeVisible();
    await expectNoSeriousOrCriticalViolations(page);
  });

  test('detalle de producto', async ({ page }) => {
    await page.goto(`/producto/${listing.id}`);
    await expect(page.getByRole('heading', { name: listing.title })).toBeVisible();
    await expectNoSeriousOrCriticalViolations(page);
  });

  test('perfil público del vendedor', async ({ page }) => {
    await page.goto(`/producto/${listing.id}`);
    const sellerProfile = page.getByRole('link', { name: 'Ver perfil' });
    await expect(sellerProfile).toBeVisible();
    await page.goto((await sellerProfile.getAttribute('href'))!);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expectNoSeriousOrCriticalViolations(page);
  });

  test('carrito', async ({ page }) => {
    await loginThroughUi(page, buyer.email);
    await page.goto('/carrito');
    await expect(page.getByRole('heading', { name: 'Tu carrito' })).toBeVisible();
    await expect(page.getByText(listing.title)).toBeVisible();
    await expectNoSeriousOrCriticalViolations(page);
  });

  test('ingreso', async ({ page }) => {
    await page.goto('/ingresar');
    await expect(page.getByRole('heading', { name: 'Ingresar' })).toBeVisible();
    await expectNoSeriousOrCriticalViolations(page);
  });

  test('publicar producto', async ({ page }) => {
    await loginThroughUi(page, seller.email);
    await page.goto('/publicar-producto');
    await expect(page.getByRole('heading', { name: 'Publicar producto' })).toBeVisible();
    await expect(page.locator('#category-parent option').nth(1)).toBeAttached();
    await expect(page.locator('#region option').nth(1)).toBeAttached();
    await expectNoSeriousOrCriticalViolations(page);
  });
});
