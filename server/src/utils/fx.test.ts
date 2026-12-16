import { exceedsUsdThreshold, FX_RATES, getFxRate } from "./fx";

describe("getFxRate", () => {
	it("returns 1 for same-currency pairs", () => {
		expect(getFxRate("EUR", "EUR")).toBe(1);
		expect(getFxRate("USD", "USD")).toBe(1);
		expect(getFxRate("GBP", "GBP")).toBe(1);
	});

	it("returns the deterministic rate for supported cross-currency pairs", () => {
		expect(getFxRate("EUR", "USD")).toBe(1.11);
		expect(getFxRate("USD", "EUR")).toBe(0.9);
		expect(getFxRate("GBP", "EUR")).toBe(1.13);
	});

	it("returns undefined for unsupported pairs", () => {
		expect(getFxRate("EUR", "JPY")).toBeUndefined();
		expect(getFxRate("JPY", "EUR")).toBeUndefined();
	});

	it("does not resolve inherited object properties as currencies", () => {
		expect(getFxRate("constructor", "EUR")).toBeUndefined();
		expect(getFxRate("EUR", "toString")).toBeUndefined();
		expect(Object.keys(FX_RATES)).toEqual(["EUR", "USD", "GBP"]);
	});
});

describe("exceedsUsdThreshold", () => {
	it("compares the USD-equivalent amount against the threshold", () => {
		expect(exceedsUsdThreshold(10000, "USD", 10000)).toBe(false);
		expect(exceedsUsdThreshold(10001, "USD", 10000)).toBe(true);
		expect(exceedsUsdThreshold(9009, "EUR", 10000)).toBe(false);
		expect(exceedsUsdThreshold(9500, "EUR", 10000)).toBe(true);
		expect(exceedsUsdThreshold(8000, "GBP", 10000)).toBe(false);
		expect(exceedsUsdThreshold(8001, "GBP", 10000)).toBe(true);
	});

	it("treats currencies without a USD rate as over the threshold", () => {
		expect(exceedsUsdThreshold(1, "JPY", 10000)).toBe(true);
	});
});
