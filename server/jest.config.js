module.exports = {
	preset: "ts-jest",
	testEnvironment: "node",
	setupFiles: ["reflect-metadata"],
	testMatch: ["<rootDir>/src/**/*.test.ts"],
	coverageReporters: ["text", "lcov"],
};
