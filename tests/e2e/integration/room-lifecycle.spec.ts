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

		await page.locator('[data-cy="room-header-invite"]').click();
		await expect(page.locator('[data-cy="invite-close"]')).toBeVisible();
		await page.locator('[data-cy="invite-close"]').click();
		await expect(page.locator('[data-cy="invite-close"]')).toBeHidden();

		expect(pageErrors).toEqual([]);
	});
});
