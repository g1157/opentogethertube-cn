import { expect, test } from "@playwright/test";

const ROOM_URL_RE = /\/room\/[^/]+/;

test.describe("room lifecycle and overlays", () => {
	test("creates a temporary room, opens command palette and invite dialog", async ({ page }) => {
		const pageErrors: string[] = [];
		page.on("pageerror", error => pageErrors.push(error.message));

		await page.goto("/");
		await page.locator('[data-cy="home-create"]').click();
		await page.waitForURL(ROOM_URL_RE);

		await expect(page.locator('[data-cy="player-container"]')).toBeVisible();
		await expect(page.locator('[data-cy="command-palette-trigger"]')).toBeVisible();

		await page.locator('[data-cy="command-palette-trigger"]').click();
		await expect(page.locator('[data-cy="command-palette"]')).toBeVisible();
		await expect(page.locator('[data-cy="command-palette-input"]')).toBeVisible();
		await page.locator('[data-cy="command-palette-close"]').click();
		await expect(page.locator('[data-cy="command-palette"]')).toBeHidden();

		await page.locator('[data-cy="open-preferences"]').click();
		await expect(page.locator('[data-cy="prefs-tab-audio"]')).toBeVisible();
		await page.locator('[data-cy="prefs-tab-audio"]').click();
		await expect(page.locator('[data-cy="chat-sound-enabled"]')).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(page.locator('[data-cy="prefs-tab-audio"]')).toBeHidden();

		await page.locator('[data-cy="theme-switcher"]').click();
		await expect(page.locator('[data-cy="theme-option-mint"]')).toBeVisible();
		await page.locator('[data-cy="theme-option-mint"]').click();
		await expect(page.locator("html")).toHaveAttribute("data-theme", "mint");

		expect(pageErrors).toEqual([]);
	});
});
