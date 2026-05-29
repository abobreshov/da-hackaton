import { test, expect } from '../fixtures/test';
import { LoginPage } from '../pages/login.page';

/**
 * Active-sessions page visibility (EPIC-02 §2.2.4).
 *
 * Regression guard for two bugs that left the page blank / unhelpful:
 *   1. auth-service had no BACKEND_TCP_HOST, so it defaulted to 127.0.0.1 and
 *      its `sessions.recordLogin` RPC to backend was silently refused — no
 *      `user_sessions` row was ever written and the list was always empty.
 *   2. The BFF hard-coded `current: false`, so even once rows appeared none
 *      was identifiable as the caller's own device.
 *
 * Asserts the user can SEE his session after login, that exactly one row is
 * flagged "This device", and that a second browser context for the same
 * account shows up as an additional device on the first device's list.
 *
 * Selectors are the e2e contract from `routes/_auth/sessions.tsx`:
 *   [data-testid="session-row"] · [data-current="true"|"false"]
 */
const USER = { email: 'user@example.com', password: 'User1234!' };
const ROW = '[data-testid="session-row"]';
const CURRENT_ROW = '[data-testid="session-row"][data-current="true"]';

test.describe('Active sessions page', () => {
  test('lists the caller session and flags it "This device"', async ({
    page,
    loginPage,
    dashboardPage,
  }) => {
    await loginPage.goto();
    await loginPage.expectLoaded();
    await loginPage.login(USER.email, USER.password);
    await dashboardPage.expectLoaded();

    await page.goto('/sessions');

    // The user must see at least his own session (the empty-list bug).
    const rows = page.locator(ROW);
    await expect(rows.first()).toBeVisible();
    expect(await rows.count()).toBeGreaterThanOrEqual(1);

    // Exactly one row is the current device, and it renders the badge.
    const current = page.locator(CURRENT_ROW);
    await expect(current).toHaveCount(1);
    await expect(current).toContainText(/this device/i);
  });

  test('a second login for the same account appears as another device', async ({
    browser,
    page,
    loginPage,
    dashboardPage,
  }) => {
    // Device A — primary context from the fixture.
    await loginPage.goto();
    await loginPage.expectLoaded();
    await loginPage.login(USER.email, USER.password);
    await dashboardPage.expectLoaded();

    // Device B — an independent context (separate cookie jar) signs in as the
    // same account, minting a second user_sessions row.
    const ctxB = await browser.newContext();
    try {
      const pageB = await ctxB.newPage();
      const loginB = new LoginPage(pageB);
      await loginB.goto();
      await loginB.login(USER.email, USER.password);

      // Device A now sees ≥2 sessions; still exactly one is "This device"
      // (its own — device B's row is present but not current).
      await expect
        .poll(
          async () => {
            await page.goto('/sessions');
            return page.locator(ROW).count();
          },
          { timeout: 15_000, message: 'expected device B session to appear on device A list' },
        )
        .toBeGreaterThanOrEqual(2);

      await expect(page.locator(CURRENT_ROW)).toHaveCount(1);
    } finally {
      await ctxB.close();
    }
  });
});
