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
