// Moves a loaded app to another hash route and waits for the router to finish. The page only
// raises a flag; the wait runs on the test side, so no promise has to live in the page across
// the route change (on the Linux runner such a promise was reported "garbage collected").
export async function routeTo(page, hash) {
  await page.evaluate((target) => {
    window.__routeDone = false;
    window.addEventListener('n2:route-changed', () => { window.__routeDone = true; }, { once: true });
    location.hash = target;
  }, hash);
  try {
    await page.waitForFunction(() => window.__routeDone === true, null, { timeout: 15_000 });
  } catch (error) {
    // Say whether the page reloaded instead (the flag is then gone) and where it ended up.
    const state = await page.evaluate(() => ({
      href: location.href,
      flag: window.__routeDone,
      navigation: performance.getEntriesByType('navigation')[0]?.type,
    })).catch((reason) => ({ unreadable: String(reason) }));
    throw new Error(`route ${hash} did not finish: ${JSON.stringify(state)}\n${error.message}`);
  }
}
