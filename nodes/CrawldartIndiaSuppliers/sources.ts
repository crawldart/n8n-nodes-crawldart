export type SourceKey = 'indiamart' | 'tradeindia' | 'exportersindia';

export interface SourceInfo {
	label: string;
	actorSlug: string;
	/** Smallest cost cap that still covers one row (pricing.json). */
	minChargeUsd: number;
	maxResultsCap: number;
	/** USD per result event, from actors/<slug>/pricing.json. */
	resultPriceUsd: number;
	/** Price shown to users, per 1,000 rows. */
	pricePer1000: string;
}

/** Apify start fee per run, from pricing.json (apify-actor-start). */
export const START_FEE_USD = 0.00005;

export const SOURCES: Record<SourceKey, SourceInfo> = {
	indiamart: {
		label: 'IndiaMART',
		actorSlug: 'indiamart-scraper',
		minChargeUsd: 0.00155,
		maxResultsCap: 200,
		resultPriceUsd: 0.0015,
		pricePer1000: '$1.50',
	},
	tradeindia: {
		label: 'TradeIndia',
		actorSlug: 'tradeindia-scraper',
		minChargeUsd: 0.00365,
		maxResultsCap: 5000,
		resultPriceUsd: 0.0036,
		pricePer1000: '$3.60',
	},
	exportersindia: {
		label: 'ExportersIndia',
		actorSlug: 'exportersindia-scraper',
		minChargeUsd: 0.00364,
		maxResultsCap: 5000,
		resultPriceUsd: 0.00359,
		pricePer1000: '$3.59',
	},
};

export function isSourceKey(value: unknown): value is SourceKey {
	return typeof value === 'string' && Object.prototype.hasOwnProperty.call(SOURCES, value);
}
