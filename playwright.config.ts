import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
	testDir: "tests/e2e/integration",
	fullyParallel: false,
	workers: 1,
	expect: {
		timeout: 15_000,
	},
	forbidOnly: !!process.env.CI,
	retries: process.env.CI ? 2 : 0,
	reporter: process.env.CI
		? [["github"], ["html", { open: "never", outputFolder: "playwright-report" }]]
		: "list",
	use: {
		baseURL: process.env.E2E_BASE_URL || "http://localhost:8080",
		viewport: { width: 1280, height: 720 },
		locale: "zh-CN",
		contextOptions: {
			reducedMotion: "reduce",
		},
		trace: "retain-on-failure",
		screenshot: "only-on-failure",
		video: process.env.CI ? "retain-on-failure" : "off",
	},
	projects: [
		{
			name: "chromium",
			use: {
				...devices["Desktop Chrome"],
				...(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}),
			},
		},
	],
	webServer: process.env.E2E_BASE_URL
		? undefined
		: {
				command: "yarn start:e2e",
				url: "http://localhost:8080/api/status",
				timeout: 120_000,
				reuseExistingServer: !process.env.CI,
			},
});
