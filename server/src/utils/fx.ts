/**
 * Deterministic FX rate table (source currency -> destination currency).
 * Based on the existing `exchange` mutation's rates, with USD->EUR and GBP->EUR lowered so that no
 * round trip or three-currency cycle multiplies to more than 1 (cycling transfers can never create money).
 */
export const FX_RATES: Readonly<Record<string, Readonly<Record<string, number>>>> = {
	EUR: { EUR: 1, USD: 1.11, GBP: 0.89 },
	USD: { USD: 1, EUR: 0.89, GBP: 0.8 },
	GBP: { GBP: 1, USD: 1.25, EUR: 1.12 },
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
