/**
 * Deterministic FX rate table (source currency -> destination currency).
 * Mirrors the rates used by the existing `exchange` mutation.
 */
export const FX_RATES: Readonly<Record<string, Readonly<Record<string, number>>>> = {
	EUR: { EUR: 1, USD: 1.11, GBP: 0.89 },
	USD: { USD: 1, EUR: 0.9, GBP: 0.8 },
	GBP: { GBP: 1, USD: 1.25, EUR: 1.13 },
};

/**
 * Returns the conversion rate from one currency to another, or undefined when the pair is unsupported.
 */
export const getFxRate = (fromCurrency: string, toCurrency: string): number | undefined => {
	const rates = Object.prototype.hasOwnProperty.call(FX_RATES, fromCurrency)
		? FX_RATES[fromCurrency]
		: undefined;
	return rates && Object.prototype.hasOwnProperty.call(rates, toCurrency)
		? rates[toCurrency]
		: undefined;
};

/**
 * Whether a whole-unit amount is worth more than `thresholdUsd` in USD. Currencies without a USD rate count as over.
 */
export const exceedsUsdThreshold = (amount: number, currency: string, thresholdUsd: number): boolean => {
	const rate = getFxRate(currency, "USD");
	return rate === undefined || amount * Math.round(rate * 100) > thresholdUsd * 100;
};
