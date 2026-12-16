module.exports = {
	preset: "ts-jest",
	testEnvironment: "node",
	roots: ["<rootDir>/src"],
	testMatch: ["**/*.test.ts"],
	collectCoverageFrom: [
		"src/resolvers/TransferResolver.ts",
		"src/utils/fx.ts",
		"src/utils/auditLog.ts",
		"src/utils/formatError.ts",
		"src/middleware.ts",
	],
	coverageReporters: ["text", "lcov"],
	coverageDirectory: "coverage",
	coverageThreshold: {
		global: { statements: 100, branches: 100, functions: 100, lines: 100 },
	},
};
