export const SUPPORTED_CURRENCIES = ["EUR", "USD", "GBP"] as const;

export const RATE_SCALE = 10000;

/**
 * Fixed FX rates in basis points (1/10000) of the destination currency per unit of the source currency.
 * Chosen so that every 2-way round trip and 3-way cycle multiplies to <= 1.0 (no arbitrage).
 */
export const FX_RATES_BP: Record<string, Record<string, number>> = {
	EUR: { EUR: 10000, USD: 11100, GBP: 8900 },
	USD: { EUR: 8900, USD: 10000, GBP: 8000 },
	GBP: { EUR: 11200, USD: 12500, GBP: 10000 },
};

export const getFxRateBp = (from: string, to: string): number | undefined => {
	if (!Object.prototype.hasOwnProperty.call(FX_RATES_BP, from)) {
		return undefined;
	}
	const rates = FX_RATES_BP[from];
	return Object.prototype.hasOwnProperty.call(rates, to) ? rates[to] : undefined;
};

/**
 * Converts a whole-unit amount using a basis-point rate, always flooring so conversion can never create funds.
 */
export const convertFloor = (amount: number, rateBp: number): number => {
	const scaled = amount * rateBp;
	return (scaled - (scaled % RATE_SCALE)) / RATE_SCALE;
};
