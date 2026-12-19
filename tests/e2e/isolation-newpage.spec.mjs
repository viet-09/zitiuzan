// v56: a page a test opens with browser.newPage() gets the isolated backend too.
import { test, expect } from './support/test.mjs';

test('browser.newPage() is answered by the fixture backend, not the real one', async ({ browser }) => {
  const page = await browser.newPage();
  await page.goto('/');
  const config = await page.evaluate(async () => (await fetch('config.json', { cache: 'no-store' })).json());
  expect(config).toEqual({ url: 'https://fixture.supabase.co', anonKey: 'local-fixture' });
  await page.close();
});
