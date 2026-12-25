import { expect, test } from "@playwright/test";

const ROOM_URL_RE = /\/room\/[^/]+/;

test.describe("mobile viewport layout", () => {
	test.use({ viewport: { width: 390, height: 844 } });

	test("renders home and room pages without horizontal overflow on mobile", async ({ page }) => {
		const pageErrors: string[] = [];
		page.on("pageerror", error => pageErrors.push(error.message));

		await page.goto("/");
		await expect(page.locator('[data-cy="home-create"]')).toBeVisible();
		const homeOverflow = await page.evaluate(
			() => document.documentElement.scrollWidth - window.innerWidth,
		);
		expect(homeOverflow).toBeLessThanOrEqual(2);

		await page.locator('[data-cy="home-create"]').click();
		await page.waitForURL(ROOM_URL_RE);
		await expect(page.locator('[data-cy="player-container"]')).toBeVisible();

		const roomOverflow = await page.evaluate(
			() => document.documentElement.scrollWidth - window.innerWidth,
		);
		expect(roomOverflow).toBeLessThanOrEqual(2);
		expect(pageErrors).toEqual([]);
	});
});
