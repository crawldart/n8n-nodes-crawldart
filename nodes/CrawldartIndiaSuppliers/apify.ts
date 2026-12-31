import { SOURCES, type SourceKey } from './sources';

export const APIFY_API = 'https://api.apify.com/v2';
/** Apify ends a run-sync call after 300 seconds. */
export const SYNC_TIMEOUT_SECS = 300;

export interface NodeInput {
	source: SourceKey;
	query: string;
	city: string;
	maxResults: number;
	maxTotalChargeUsd?: number;
}

/** Thrown for every problem the user should see. Messages never contain the token. */
export class CrawldartError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'CrawldartError';
	}
}

export function timeoutMessage(): string {
	return `The Apify run did not finish within ${SYNC_TIMEOUT_SECS} seconds, the longest Apify waits for a direct result. Rows found before the stop are still billed; open the run in Apify Console to get them. Lower Max Results or set Max Cost Per Run, then run again.`;
}

export function scrubSecrets(text: string, token?: string): string {
	let out = text.replace(/apify_api_[A-Za-z0-9]+/g, '[redacted]');
	if (token && token.length >= 8) out = out.split(token).join('[redacted]');
	return out;
}

/** Check the fields and build the actor input. Only keys the actor accepts; empty optional keys left out. */
export function buildActorInput(input: NodeInput): Record<string, unknown> {
	const info = SOURCES[input.source];
	const query = input.query.trim();
	if (!query) throw new CrawldartError('Search Query is empty. Enter a keyword or a ' + info.label + ' URL.');
	const max = input.maxResults;
	if (!Number.isInteger(max) || max < 1 || max > info.maxResultsCap) {
		throw new CrawldartError(
			`Max Results must be a whole number from 1 to ${info.maxResultsCap} for ${info.label}.`,
		);
	}
	const body: Record<string, unknown> = { query, maxResults: max };
	const city = input.city.trim();
	if (city) body.city = city;
	return body;
}

export function buildQueryString(input: NodeInput): Record<string, string | number> {
	const qs: Record<string, string | number> = { timeout: SYNC_TIMEOUT_SECS };
	const cap = input.maxTotalChargeUsd;
	if (cap !== undefined && cap !== null) {
		if (typeof cap !== 'number' || !Number.isFinite(cap) || cap < 0) {
			throw new CrawldartError('Max Cost Per Run must be a number of 0 or more. 0 or empty means no cap.');
		}
		const info = SOURCES[input.source];
		if (cap > 0 && cap < info.minChargeUsd) {
			throw new CrawldartError(`Max Cost Per Run must be at least $${info.minChargeUsd} for ${info.label}, or 0 for no cap.`);
		}
		if (cap > 0) qs.maxTotalChargeUsd = cap;
	}
	return qs;
}

export function actorRunUrl(source: SourceKey): string {
	return `${APIFY_API}/acts/crawldart~${SOURCES[source].actorSlug}/run-sync-get-dataset-items`;
}

function messageFromBody(body: unknown): string {
	if (body && typeof body === 'object') {
		const b = body as { error?: { message?: string; type?: string }; message?: string };
		if (b.error?.message) return b.error.message;
		if (b.message) return b.message;
		try {
			return JSON.stringify(body).slice(0, 400);
		} catch {
			return '';
		}
	}
	if (typeof body === 'string') {
		try {
			return messageFromBody(JSON.parse(body));
		} catch {
			return body.slice(0, 400);
		}
	}
	return '';
}

function parseJson(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		return undefined;
	}
}

function isTimeoutBody(body: unknown): boolean {
	let parsed = body;
	if (typeof body === 'string') {
		try {
			parsed = JSON.parse(body);
		} catch {
			return /timed[- ]?out|timeout/i.test(body);
		}
	}
	const type = isRecord(parsed) && isRecord(parsed.error) ? String(parsed.error.type ?? '') : '';
	return /timeout|timed-out/i.test(type) || /timed[- ]?out|timeout/i.test(messageFromBody(parsed));
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function errorCode(row: Record<string, unknown>): string | null {
	const code = row.error_code;
	return typeof code === 'string' && code.length > 0 ? code : null;
}

function errorRowMessage(label: string, row: Record<string, unknown>): string {
	const code = errorCode(row) ?? 'error';
	const detail = typeof row.error === 'string' && row.error ? ` ${row.error}` : '';
	const hints: Record<string, string> = {
		blocked: 'The site refused the request. Result rows were not billed. Try again later or try another query.',
		rate_limited: 'The site asked to slow down. Wait, then try a smaller Max Results.',
		login_required: 'This page needs a login. The actor reads public pages only.',
		unsupported_input: 'Use a keyword or a supported category URL.',
	};
	const hint = hints[code] ? ` ${hints[code]}` : '';
	return `${label} returned no supplier rows (${code}).${detail}${hint}`;
}

export interface HttpResult {
	statusCode: number;
	body: unknown;
}

export interface ParsedRun {
	rows: Array<Record<string, unknown>>;
	errorRows: Array<Record<string, unknown>>;
}

/** Turn the Apify response into supplier rows, or throw a clear error. */
export function parseRunResponse(source: SourceKey, res: HttpResult, token?: string): ParsedRun {
	const label = SOURCES[source].label;
	const status = res.statusCode;
	if (status === 403) {
		throw new CrawldartError(
			scrubSecrets(
				`Apify refused the run (HTTP 403): ${messageFromBody(res.body) || 'no details'}. Check that the token in the Crawldart Apify API credential may run actors.`,
				token,
			),
		);
	}
	if (status === 401) {
		throw new CrawldartError(
			'Apify rejected the API token. Check the Crawldart Apify API credential. Create a token at https://console.apify.com/account/integrations',
		);
	}
	if (status === 404) {
		throw new CrawldartError(`The Apify actor crawldart/${SOURCES[source].actorSlug} was not found.`);
	}
	if (status === 408 || (status >= 400 && isTimeoutBody(res.body))) {
		throw new CrawldartError(timeoutMessage());
	}
	if (status < 200 || status >= 300) {
		throw new CrawldartError(
			scrubSecrets(`The Apify run failed (HTTP ${status}): ${messageFromBody(res.body) || 'no details'}`, token),
		);
	}

	const body = typeof res.body === 'string' ? parseJson(res.body) : res.body;
	if (body === undefined) throw new CrawldartError('Apify returned a response that was not JSON.');
	if (!Array.isArray(body)) {
		throw new CrawldartError(scrubSecrets(`Apify did not return dataset rows. ${messageFromBody(body)}`, token));
	}

	const rows: Array<Record<string, unknown>> = [];
	const errorRows: Array<Record<string, unknown>> = [];
	for (const item of body) {
		if (!isRecord(item)) continue;
		if (errorCode(item)) errorRows.push(item);
		else rows.push(item);
	}
	if (rows.length === 0 && errorRows.length > 0) {
		throw new CrawldartError(scrubSecrets(errorRowMessage(label, errorRows[0]), token));
	}
	return { rows, errorRows };
}

/** Turn a thrown request error into a safe message. */
export function requestErrorMessage(error: unknown, token?: string): string {
	if (error instanceof CrawldartError) return error.message;
	const e = (error ?? {}) as {
		message?: string;
		code?: string;
		cause?: { code?: string; message?: string };
		httpCode?: string | number;
	};
	const code = e.code ?? e.cause?.code ?? '';
	const msg = `${e.message ?? ''} ${e.cause?.message ?? ''}`;
	if (/^(ETIMEDOUT|ECONNABORTED|ESOCKETTIMEDOUT)$/.test(code) || /timeout|timed out/i.test(msg) || String(e.httpCode) === '408') {
		return timeoutMessage();
	}
	if (String(e.httpCode) === '401' || String(e.httpCode) === '403') {
		return 'Apify rejected the API token. Check the Crawldart Apify API credential. Create a token at https://console.apify.com/account/integrations';
	}
	const reason = (e.message ?? 'unknown error').trim();
	return scrubSecrets(`Could not reach the Apify API: ${reason}`, token);
}
