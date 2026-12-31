import {
	NodeConnectionTypes,
	NodeOperationError,
	type IDataObject,
	type IExecuteFunctions,
	type IHttpRequestOptions,
	type INodeExecutionData,
	type INodeProperties,
	type INodeType,
	type INodeTypeDescription,
} from 'n8n-workflow';
import {
	actorRunUrl,
	buildActorInput,
	buildQueryString,
	parseRunResponse,
	requestErrorMessage,
	SYNC_TIMEOUT_SECS,
	type HttpResult,
	type NodeInput,
} from './apify';
import { isSourceKey, SOURCES, START_FEE_USD, type SourceKey } from './sources';

const CREDENTIAL = 'crawldartApifyApi';

function maxResultsField(source: SourceKey): INodeProperties {
	const info = SOURCES[source];
	return {
		displayName: 'Max Results',
		name: 'maxResults',
		type: 'number',
		typeOptions: { minValue: 1, maxValue: info.maxResultsCap, numberPrecision: 0 },
		default: 20,
		description: `Max number of supplier rows to return, up to ${info.maxResultsCap}. ${info.label} costs ${info.pricePer1000} per 1,000 rows on your Apify account.`,
		displayOptions: { show: { source: [source] } },
	};
}

export class CrawldartIndiaSuppliers implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'crawldart India B2B Suppliers',
		name: 'crawldartIndiaSuppliers',
		icon: 'file:crawldart.svg',
		group: ['input'],
		version: 1,
		subtitle: '={{$parameter["source"] + ": " + $parameter["query"]}}',
		description: 'Get Indian supplier rows from IndiaMART, TradeIndia or ExportersIndia through crawldart actors on your Apify account',
		defaults: {
			name: 'crawldart India B2B Suppliers',
		},
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: CREDENTIAL, required: true }],
		properties: [
			{
				displayName: 'Source',
				name: 'source',
				type: 'options',
				noDataExpression: true,
				options: [
					{
						name: 'IndiaMART',
						value: 'indiamart',
						description: 'Suppliers with product, price in INR, city, GST badge and rating',
						action: 'Get suppliers from IndiaMART',
					},
					{
						name: 'TradeIndia',
						value: 'tradeindia',
						description: 'Suppliers with products, city, state, GST status and member years',
						action: 'Get suppliers from TradeIndia',
					},
					{
						name: 'ExportersIndia',
						value: 'exportersindia',
						description: 'Exporters and suppliers with GST number when shown, year established and business type',
						action: 'Get suppliers from ExportersIndia',
					},
				],
				default: 'indiamart',
			},
			{
				displayName: 'Search Query',
				name: 'query',
				type: 'string',
				required: true,
				default: '',
				placeholder: 'e.g. led bulb',
				description:
					'Product keyword such as "led bulb", or a category, city category or supplier profile URL from the chosen site',
			},
			{
				displayName: 'City',
				name: 'city',
				type: 'string',
				default: '',
				placeholder: 'e.g. Mumbai',
				description: 'Indian city to keep suppliers from. Leave empty for all of India.',
			},
			maxResultsField('indiamart'),
			maxResultsField('tradeindia'),
			maxResultsField('exportersindia'),
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				options: [
					{
						displayName: 'Max Cost Per Run (USD)',
						name: 'maxTotalChargeUsd',
						type: 'number',
						typeOptions: { minValue: 0, numberPrecision: 4 },
						default: 0,
						description: `Apify stops the run at this cost and keeps the rows found so far. 0 or not added means no cap. Price per 1,000 rows: IndiaMART ${SOURCES.indiamart.pricePer1000}, TradeIndia ${SOURCES.tradeindia.pricePer1000}, ExportersIndia ${SOURCES.exportersindia.pricePer1000}, plus $${START_FEE_USD} per run.`,
					},
				],
			},
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const out: INodeExecutionData[] = [];
		let token: string | undefined;
		let skippedErrorRows = 0;

		for (let i = 0; i < items.length; i++) {
			try {
				const source = this.getNodeParameter('source', i) as string;
				if (!isSourceKey(source)) {
					throw new NodeOperationError(this.getNode(), `Unknown source "${source}"`, { itemIndex: i });
				}
				const options = this.getNodeParameter('options', i, {}) as IDataObject;
				const input: NodeInput = {
					source,
					query: String(this.getNodeParameter('query', i, '') ?? ''),
					city: String(this.getNodeParameter('city', i, '') ?? ''),
					maxResults: Number(this.getNodeParameter('maxResults', i, 20)),
					maxTotalChargeUsd:
						options.maxTotalChargeUsd === undefined || options.maxTotalChargeUsd === ''
							? undefined
							: Number(options.maxTotalChargeUsd),
				};

				let result: HttpResult;
				try {
					const body = buildActorInput(input);
					const qs = buildQueryString(input);
					if (token === undefined) {
						const creds = await this.getCredentials(CREDENTIAL);
						token = typeof creds?.apiToken === 'string' ? creds.apiToken : '';
					}
					const request: IHttpRequestOptions = {
						method: 'POST',
						url: actorRunUrl(source),
						qs,
						body,
						json: true,
						timeout: (SYNC_TIMEOUT_SECS + 15) * 1000,
						returnFullResponse: true,
						ignoreHttpStatusErrors: true,
					};
					const response = (await this.helpers.httpRequestWithAuthentication.call(
						this,
						CREDENTIAL,
						request,
					)) as { statusCode?: number; body?: unknown };
					result = { statusCode: Number(response?.statusCode ?? 0), body: response?.body };
				} catch (error) {
					throw new NodeOperationError(this.getNode(), requestErrorMessage(error, token), { itemIndex: i });
				}

				let parsed;
				try {
					parsed = parseRunResponse(source, result, token);
				} catch (error) {
					throw new NodeOperationError(this.getNode(), requestErrorMessage(error, token), { itemIndex: i });
				}
				skippedErrorRows += parsed.errorRows.length;
				for (const row of parsed.rows) {
					out.push({ json: row as IDataObject, pairedItem: { item: i } });
				}
			} catch (error) {
				if (this.continueOnFail()) {
					out.push({ json: { error: (error as Error).message }, pairedItem: { item: i } });
					continue;
				}
				throw new NodeOperationError(
					this.getNode(),
					error instanceof NodeOperationError ? error : requestErrorMessage(error, token),
					{ itemIndex: i },
				);
			}
		}

		if (skippedErrorRows > 0 && typeof this.addExecutionHints === 'function') {
			this.addExecutionHints({
				message: `${skippedErrorRows} error ${skippedErrorRows === 1 ? 'row was' : 'rows were'} left out (for example a blocked page). The supplier rows found are returned.`,
				type: 'warning',
				location: 'outputPane',
			});
		}

		return [out];
	}
}
