import { expect, test } from "@playwright/test";

const ROOM_URL_RE = /\/room\/[^/]+/;

test.describe("multi-viewer room chat sync", () => {
	test("delivers a chat message between two independent viewers in the same room", async ({
		browser,
	}) => {
		const contextA = await browser.newContext({ locale: "zh-CN" });
		const contextB = await browser.newContext({ locale: "zh-CN" });
		const pageA = await contextA.newPage();
		const pageB = await contextB.newPage();

		try {
			await pageA.goto("/");
			await pageA.locator('[data-cy="home-create"]').click();
			await pageA.waitForURL(ROOM_URL_RE);
			const roomUrl = pageA.url();

			await pageB.goto(roomUrl);
			await expect(pageA.locator('[data-cy="player-container"]')).toBeVisible();
			await expect(pageB.locator('[data-cy="player-container"]')).toBeVisible();

			const chatInputA = pageA.locator(
				'[data-cy="chat-input"] input, [data-cy="chat-input"]',
			);
			await expect(chatInputA.first()).toBeVisible();

			const message = `playwright-sync-${Date.now()}`;
			await chatInputA.first().fill(message);
			await pageA.locator('[data-cy="chat-send"]').click();

			await expect(pageA.locator("body")).toContainText(message);
			await expect(pageB.locator("body")).toContainText(message, { timeout: 10_000 });
		} finally {
			await contextA.close();
			await contextB.close();
		}
	});
});
