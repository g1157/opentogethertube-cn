/// <reference types="vitest" />
import os from "node:os";
import { defineConfig, configDefaults } from "vitest/config";

const defaultMaxWorkers =
	process.env.DB_MODE === "postgres" ? 4 : Math.min(8, Math.max(4, os.cpus().length));

export default defineConfig({
	test: {
		exclude: [...configDefaults.exclude, "ts-out"],
		pool: "forks",
		// SQLite tests copy the migrated template per worker via VITEST_POOL_ID so workers do
		// not contend on one file; Postgres runs share one database so stay capped at 4.
		maxWorkers: process.env.VITEST_MAX_WORKERS
			? Number(process.env.VITEST_MAX_WORKERS)
			: defaultMaxWorkers,
		globalSetup: ["./tests/unit/vitest.global-setup.ts"],
		setupFiles: ["./tests/unit/jest.setup.redis-mock.js"],
		coverage: {
			exclude: [
				...(configDefaults.coverage.exclude ?? []),
				"config/**",
				"migrations/**",
				"**/tests/**",
				"**/common/**",
				"**/*.spec-d.ts",
				// Compiled output of `tsc`; a stale copy used to crash the coverage
				// conversion (its source maps point at files that no longer exist).
				"ts-out",
				"ts-out/**",
			],
		},
		typecheck: {
			enabled: true,
			include: ["**/*.spec-d.ts"],
		},
	},
});
