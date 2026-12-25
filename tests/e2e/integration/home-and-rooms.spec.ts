import { expect, test } from "@playwright/test";

test.describe("home and room discovery", () => {
	test("loads the home page cleanly and navigates to public rooms and help", async ({ page }) => {
		const pageErrors: string[] = [];
		page.on("pageerror", error => pageErrors.push(error.message));

		await page.goto("/");
		await expect(page.locator('[data-cy="home-create"]')).toBeVisible();
		await expect(page.locator('[data-cy="home-quickstart-url"]')).toBeVisible();

		await page.goto("/rooms");
		await expect(page.locator('[data-cy="rooms-search"]')).toBeVisible();
		await expect(page.locator('[data-cy="rooms-sort"]')).toBeVisible();
		await page.locator('[data-cy="rooms-search"]').fill("nonexistent-room-query");
		await expect(page.locator('[data-cy="rooms-search"]')).toHaveValue(
			"nonexistent-room-query",
		);

		await page.goto("/help");
		await expect(page.locator("main")).toBeVisible();
		expect(pageErrors).toEqual([]);
	});
});
