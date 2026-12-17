import { FX_RATES_BP, RATE_SCALE, SUPPORTED_CURRENCIES, convertFloor, getFxRateBp } from "./fx";

describe("fx rates", () => {
	it("uses 1:1 for same-currency pairs", () => {
		SUPPORTED_CURRENCIES.forEach((currency) => {
			expect(getFxRateBp(currency, currency)).toBe(RATE_SCALE);
		});
	});

	it("defines a rate for every supported pair", () => {
		SUPPORTED_CURRENCIES.forEach((from) => {
			SUPPORTED_CURRENCIES.forEach((to) => {
				expect(getFxRateBp(from, to)).toBeGreaterThan(0);
			});
		});
		expect(Object.keys(FX_RATES_BP).sort()).toEqual([...SUPPORTED_CURRENCIES].sort());
	});

	it("rejects unsupported currencies and pairs", () => {
		expect(getFxRateBp("EUR", "JPY")).toBeUndefined();
		expect(getFxRateBp("JPY", "EUR")).toBeUndefined();
		expect(getFxRateBp("JPY", "JPY")).toBeUndefined();
		expect(getFxRateBp("toString", "EUR")).toBeUndefined();
		expect(getFxRateBp("EUR", "constructor")).toBeUndefined();
	});

	it("has no 2-way round trip with a product above 1.0", () => {
		SUPPORTED_CURRENCIES.forEach((a) => {
			SUPPORTED_CURRENCIES.forEach((b) => {
				const product = (getFxRateBp(a, b)! / RATE_SCALE) * (getFxRateBp(b, a)! / RATE_SCALE);
				expect(product).toBeLessThanOrEqual(1);
			});
		});
	});

	it("has no 3-way cycle with a product above 1.0", () => {
		SUPPORTED_CURRENCIES.forEach((a) => {
			SUPPORTED_CURRENCIES.forEach((b) => {
				SUPPORTED_CURRENCIES.forEach((c) => {
					const product =
						(getFxRateBp(a, b)! / RATE_SCALE) *
						(getFxRateBp(b, c)! / RATE_SCALE) *
						(getFxRateBp(c, a)! / RATE_SCALE);
					expect(product).toBeLessThanOrEqual(1);
				});
			});
		});
	});

	it("never gains funds when cycling integer transfers through every 3-way path", () => {
		SUPPORTED_CURRENCIES.forEach((a) => {
			SUPPORTED_CURRENCIES.forEach((b) => {
				SUPPORTED_CURRENCIES.forEach((c) => {
					[1, 7, 99, 100, 12345, 1000000].forEach((start) => {
						const end = convertFloor(convertFloor(convertFloor(start, getFxRateBp(a, b)!), getFxRateBp(b, c)!), getFxRateBp(c, a)!);
						expect(end).toBeLessThanOrEqual(start);
					});
				});
			});
		});
	});
});

describe("convertFloor", () => {
	it("converts exactly when the result is whole", () => {
		expect(convertFloor(100, 11100)).toBe(111);
		expect(convertFloor(8000, 12500)).toBe(10000);
	});

	it("floors fractional results instead of rounding up", () => {
		expect(convertFloor(1, 8900)).toBe(0);
		expect(convertFloor(9, 11100)).toBe(9);
		expect(convertFloor(50, 11200)).toBe(56);
		expect(convertFloor(1000000, 8900)).toBe(890000);
	});
});
