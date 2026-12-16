import { exceedsUsdThreshold, FX_RATES, getFxRate } from "./fx";

describe("getFxRate", () => {
	it("returns 1 for same-currency pairs", () => {
		expect(getFxRate("EUR", "EUR")).toBe(1);
		expect(getFxRate("USD", "USD")).toBe(1);
		expect(getFxRate("GBP", "GBP")).toBe(1);
	});

	it("returns the deterministic rate for supported cross-currency pairs", () => {
		expect(getFxRate("EUR", "USD")).toBe(1.11);
		expect(getFxRate("USD", "EUR")).toBe(0.89);
		expect(getFxRate("GBP", "EUR")).toBe(1.12);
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

describe("FX_RATES arbitrage safety", () => {
	const currencies = Object.keys(FX_RATES);
	const rate = (from: string, to: string) => getFxRate(from, to) as number;

	it("never multiplies to more than 1 on any round trip", () => {
		currencies.forEach((a) =>
			currencies.forEach((b) => expect(rate(a, b) * rate(b, a)).toBeLessThanOrEqual(1))
		);
	});

	it("never multiplies to more than 1 on any three-currency cycle", () => {
		currencies.forEach((a) =>
			currencies.forEach((b) =>
				currencies.forEach((c) => expect(rate(a, b) * rate(b, c) * rate(c, a)).toBeLessThanOrEqual(1))
			)
		);
	});

	it("never increases a whole-unit balance when cycling with floored credits", () => {
		const convert = (amount: number, from: string, to: string) =>
			Math.floor((amount * Math.round(rate(from, to) * 100)) / 100);

		currencies.forEach((a) =>
			currencies.forEach((b) =>
				currencies.forEach((c) => {
					for (let amount = 1; amount <= 5000; amount += 7) {
						expect(convert(convert(convert(amount, a, b), b, c), c, a)).toBeLessThanOrEqual(amount);
						expect(convert(convert(amount, a, b), b, a)).toBeLessThanOrEqual(amount);
					}
				})
			)
		);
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
