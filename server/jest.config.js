module.exports = {
	preset: "ts-jest",
	testEnvironment: "node",
	roots: ["<rootDir>/src"],
	collectCoverageFrom: ["src/**/*.ts", "!src/**/*.test.ts", "!src/index.ts", "!src/seed.ts"],
	coverageDirectory: "coverage",
	coverageReporters: ["text", "lcov"],
};
