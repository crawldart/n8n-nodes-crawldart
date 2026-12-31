'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const dist = path.join(__dirname, '..', 'dist');
const { CrawldartIndiaSuppliers } = require(path.join(dist, 'nodes/CrawldartIndiaSuppliers/CrawldartIndiaSuppliers.node.js'));
const { CrawldartApifyApi } = require(path.join(dist, 'credentials/CrawldartApifyApi.credentials.js'));

const TOKEN = 'apify_api_SECRETtoken1234567890';

const ROW_IM = {
	id: '2853975686230', source: 'indiamart', source_url: 'https://www.indiamart.com/proddetail/x.html',
	scraped_at: '2026-12-04T10:31:39.519Z', input_query: 'led bulb', company: 'Bhagwati Lighting Industries',
	gst_verified: true, error_code: null, error: null,
};
const errorRow = (code, msg) => ({
	id: `error_${code}_abc`, source: 'tradeindia', source_url: null, scraped_at: '2026-12-04T10:31:39.519Z',
	input_query: 'x', company: null, error_code: code, error: msg,
});

/**
 * Fake IExecuteFunctions. params: one object per input item.
 * respond(request, callIndex) returns { statusCode, body } or throws.
 */
function makeContext({ params, respond, continueOnFail = false }) {
	const calls = [];
	const hints = [];
	const node = { name: 'crawldart', type: 'n8n-nodes-crawldart.crawldartIndiaSuppliers', typeVersion: 1, parameters: {} };
	const ctx = {
		getInputData: () => params.map(() => ({ json: {} })),
		getNodeParameter: (name, i, fallback) => {
			const v = params[i][name];
			if (v === undefined) {
				if (fallback !== undefined) return fallback;
				throw new Error(`missing parameter ${name}`);
			}
			return v;
		},
		getNode: () => node,
		getCredentials: async () => ({ apiToken: TOKEN }),
		continueOnFail: () => continueOnFail,
		addExecutionHints: (...h) => hints.push(...h),
		helpers: {
			httpRequestWithAuthentication: async function (credName, request) {
				calls.push({ credName, request });
				return respond(request, calls.length - 1);
			},
		},
	};
	return { ctx, calls, hints };
}

async function run(opts) {
	const node = new CrawldartIndiaSuppliers();
	const c = makeContext(opts);
	const out = await node.execute.call(c.ctx);
	return { out: out[0], ...c };
}

const ok = (rows) => () => ({ statusCode: 201, body: rows });

test('description: usableAsTool, three sources, caps per source', () => {
	const d = new CrawldartIndiaSuppliers().description;
	assert.equal(d.usableAsTool, true);
	const source = d.properties.find((p) => p.name === 'source');
	assert.deepEqual(source.options.map((o) => o.value), ['indiamart', 'tradeindia', 'exportersindia']);
	const caps = d.properties.filter((p) => p.name === 'maxResults').map((p) => [p.displayOptions.show.source[0], p.typeOptions.maxValue, p.default]);
	assert.deepEqual(caps, [['indiamart', 200, 20], ['tradeindia', 5000, 20], ['exportersindia', 5000, 20]]);
	const cost = d.properties.find((p) => p.name === 'options').options[0];
	assert.equal(cost.name, 'maxTotalChargeUsd');
	assert.match(cost.description, /\$1\.50/);
	assert.match(cost.description, /\$3\.60/);
	assert.match(cost.description, /\$3\.59/);
});

test('credential: password token, Bearer header, users/me test', () => {
	const c = new CrawldartApifyApi();
	assert.equal(c.properties[0].typeOptions.password, true);
	assert.equal(c.authenticate.properties.headers.Authorization, '=Bearer {{$credentials.apiToken}}');
	assert.equal(c.test.request.baseURL + c.test.request.url, 'https://api.apify.com/v2/users/me');
});

for (const [source, slug] of [
	['indiamart', 'indiamart-scraper'],
	['tradeindia', 'tradeindia-scraper'],
	['exportersindia', 'exportersindia-scraper'],
]) {
	test(`input mapping: ${source}`, async () => {
		const { out, calls } = await run({
			params: [{ source, query: '  led bulb ', city: 'Mumbai', maxResults: 15, options: {} }],
			respond: ok([ROW_IM]),
		});
		assert.equal(calls.length, 1);
		const { credName, request } = calls[0];
		assert.equal(credName, 'crawldartApifyApi');
		assert.equal(request.method, 'POST');
		assert.equal(request.url, `https://api.apify.com/v2/acts/crawldart~${slug}/run-sync-get-dataset-items`);
		assert.deepEqual(request.body, { query: 'led bulb', maxResults: 15, city: 'Mumbai' });
		assert.deepEqual(request.qs, { timeout: 300 });
		assert.equal(out.length, 1);
	});
}

test('input mapping: empty city left out, no extra keys', async () => {
	const { calls } = await run({
		params: [{ source: 'tradeindia', query: 'led bulbs', city: '  ', maxResults: 20, options: {} }],
		respond: ok([]),
	});
	assert.deepEqual(calls[0].request.body, { query: 'led bulbs', maxResults: 20 });
});

test('cap by source: IndiaMART rejects 201, TradeIndia and ExportersIndia accept 5000 and reject 5001', async () => {
	await assert.rejects(
		run({ params: [{ source: 'indiamart', query: 'a', city: '', maxResults: 201, options: {} }], respond: ok([]) }),
		/1 to 200 for IndiaMART/,
	);
	for (const source of ['tradeindia', 'exportersindia']) {
		const { calls } = await run({ params: [{ source, query: 'a', city: '', maxResults: 5000, options: {} }], respond: ok([]) });
		assert.equal(calls[0].request.body.maxResults, 5000);
		await assert.rejects(
			run({ params: [{ source, query: 'a', city: '', maxResults: 5001, options: {} }], respond: ok([]) }),
			/1 to 5000/,
		);
	}
	await assert.rejects(
		run({ params: [{ source: 'indiamart', query: 'a', city: '', maxResults: 0, options: {} }], respond: ok([]) }),
		/1 to 200/,
	);
});

test('cost cap goes in the query string; 0 or missing sends none', async () => {
	const a = await run({ params: [{ source: 'indiamart', query: 'a', city: '', maxResults: 20, options: { maxTotalChargeUsd: 0.05 } }], respond: ok([]) });
	assert.deepEqual(a.calls[0].request.qs, { timeout: 300, maxTotalChargeUsd: 0.05 });
	assert.equal(a.calls[0].request.body.maxTotalChargeUsd, undefined);
	const b = await run({ params: [{ source: 'indiamart', query: 'a', city: '', maxResults: 20, options: { maxTotalChargeUsd: 0 } }], respond: ok([]) });
	assert.deepEqual(b.calls[0].request.qs, { timeout: 300 });
	const c = await run({ params: [{ source: 'indiamart', query: 'a', city: '', maxResults: 20 }], respond: ok([]) });
	assert.deepEqual(c.calls[0].request.qs, { timeout: 300 });
});

test('zero matches is an empty success', async () => {
	const { out } = await run({ params: [{ source: 'indiamart', query: 'qwzxvbnm', city: '', maxResults: 20, options: {} }], respond: ok([]) });
	assert.deepEqual(out, []);
});

test('one output item per row with pairedItem', async () => {
	const rows = [ROW_IM, { ...ROW_IM, id: '2' }, { ...ROW_IM, id: '3' }];
	const { out } = await run({ params: [{ source: 'indiamart', query: 'a', city: '', maxResults: 20, options: {} }], respond: ok(rows) });
	assert.equal(out.length, 3);
	assert.deepEqual(out.map((o) => o.json.id), ['2853975686230', '2', '3']);
	for (const o of out) assert.deepEqual(o.pairedItem, { item: 0 });
});

test('error rows only: surfaces as an error, not an empty success', async () => {
	await assert.rejects(
		run({
			params: [{ source: 'tradeindia', query: 'a', city: '', maxResults: 20, options: {} }],
			respond: ok([errorRow('blocked', 'HTTP 403 on category page')]),
		}),
		(err) => /TradeIndia returned no supplier rows \(blocked\)/.test(err.message) && /HTTP 403 on category page/.test(err.message),
	);
});

test('error rows mixed with data rows: data returned, error rows left out with a warning hint', async () => {
	const { out, hints } = await run({
		params: [{ source: 'indiamart', query: 'a', city: '', maxResults: 20, options: {} }],
		respond: ok([ROW_IM, errorRow('rate_limited', '429')]),
	});
	assert.equal(out.length, 1);
	assert.equal(out[0].json.error_code, null);
	assert.equal(hints.length, 1);
	assert.match(hints[0].message, /1 error row was left out/);
});

test('failed run (non-2xx) surfaces as an error', async () => {
	await assert.rejects(
		run({
			params: [{ source: 'exportersindia', query: 'a', city: '', maxResults: 20, options: {} }],
			respond: () => ({ statusCode: 400, body: { error: { type: 'run-failed', message: 'Actor run failed: blocked' } } }),
		}),
		/HTTP 400.*Actor run failed: blocked/,
	);
});

test('timeout: HTTP 408 and a client timeout both tell the user to lower Max Results', async () => {
	const p = [{ source: 'tradeindia', query: 'a', city: '', maxResults: 5000, options: {} }];
	await assert.rejects(
		run({ params: p, respond: () => ({ statusCode: 408, body: { error: { type: 'run-timeout-exceeded', message: 'Actor run did not finish' } } }) }),
		/300 seconds.*Lower Max Results/,
	);
	await assert.rejects(
		run({ params: p, respond: () => { const e = new Error('timeout of 315000ms exceeded'); e.code = 'ECONNABORTED'; throw e; } }),
		/300 seconds.*Lower Max Results/,
	);
});

test('auth error: clear message, token never shown', async () => {
	const p = [{ source: 'indiamart', query: 'a', city: '', maxResults: 20, options: {} }];
	await assert.rejects(
		run({ params: p, respond: () => ({ statusCode: 401, body: { error: { type: 'user-or-token-not-found', message: `User was not found or authentication token is not valid: ${TOKEN}` } } }) }),
		(err) => /rejected the API token/.test(err.message) && !err.message.includes(TOKEN) && !JSON.stringify(err).includes(TOKEN),
	);
	await assert.rejects(
		run({ params: p, respond: () => ({ statusCode: 500, body: `internal error for Bearer ${TOKEN}` }) }),
		(err) => /HTTP 500/.test(err.message) && !err.message.includes(TOKEN) && err.message.includes('[redacted]'),
	);
	await assert.rejects(
		run({ params: p, respond: () => { throw new Error(`socket hang up Authorization: Bearer ${TOKEN}`); } }),
		(err) => !err.message.includes(TOKEN) && /Could not reach the Apify API/.test(err.message),
	);
});

test('continueOnFail: error item with pairedItem, next item still runs', async () => {
	const { out, calls } = await run({
		continueOnFail: true,
		params: [
			{ source: 'indiamart', query: 'a', city: '', maxResults: 20, options: {} },
			{ source: 'tradeindia', query: 'b', city: '', maxResults: 20, options: {} },
		],
		respond: (_req, n) => (n === 0 ? { statusCode: 401, body: {} } : { statusCode: 201, body: [ROW_IM] }),
	});
	assert.equal(calls.length, 2);
	assert.equal(out.length, 2);
	assert.match(out[0].json.error, /rejected the API token/);
	assert.deepEqual(out[0].pairedItem, { item: 0 });
	assert.deepEqual(out[1].pairedItem, { item: 1 });
	assert.equal(out[1].json.company, 'Bhagwati Lighting Industries');
});

test('two input items: handled one by one, pairedItem points at the right item', async () => {
	const { out, calls } = await run({
		params: [
			{ source: 'indiamart', query: 'led bulb', city: '', maxResults: 2, options: {} },
			{ source: 'exportersindia', query: 'cotton yarn', city: 'Delhi', maxResults: 1, options: {} },
		],
		respond: (req) => ({ statusCode: 201, body: req.body.query === 'led bulb' ? [ROW_IM, { ...ROW_IM, id: '2' }] : [{ ...ROW_IM, id: 'e1', source: 'exportersindia' }] }),
	});
	assert.equal(calls.length, 2);
	assert.match(calls[0].request.url, /indiamart-scraper/);
	assert.match(calls[1].request.url, /exportersindia-scraper/);
	assert.deepEqual(out.map((o) => [o.json.id, o.pairedItem.item]), [['2853975686230', 0], ['2', 0], ['e1', 1]]);
});

test('empty query is an error before any request', async () => {
	const { ctx, calls } = makeContext({ params: [{ source: 'indiamart', query: '   ', city: '', maxResults: 20, options: {} }], respond: ok([]) });
	await assert.rejects(new CrawldartIndiaSuppliers().execute.call(ctx), /Search Query is empty/);
	assert.equal(calls.length, 0);
});

test('403 shows the reason Apify gives, with the token hidden', async () => {
	await assert.rejects(
		run({ params: [{ source: 'indiamart', query: 'a', city: '', maxResults: 20, options: {} }], respond: () => ({ statusCode: 403, body: { error: { message: `Token lacks permission ${TOKEN}` } } }) }),
		(err) => /HTTP 403/.test(err.message) && /lacks permission/.test(err.message) && !err.message.includes(TOKEN),
	);
});

test('a cost cap too small for one row is refused before any request', async () => {
	let calls = 0;
	await assert.rejects(
		run({ params: [{ source: 'indiamart', query: 'a', city: '', maxResults: 20, options: { maxTotalChargeUsd: 0.001 } }], respond: () => { calls++; return { statusCode: 201, body: [] }; } }),
		/at least \$0\.00155 for IndiaMART/,
	);
	assert.equal(calls, 0);
});
