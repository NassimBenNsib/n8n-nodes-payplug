import {
	NodeApiError,
	NodeConnectionTypes,
	NodeOperationError,
	type IDataObject,
	type IExecuteFunctions,
	type INodeExecutionData,
	type INodeProperties,
	type INodeType,
	type INodeTypeDescription,
	type JsonObject,
} from 'n8n-workflow';
import {
	buildPaymentBody,
	buildRefundBody,
	checkObject,
	CREDENTIAL_NAME,
	paymentPath,
	refundPath,
	shapePayment,
	type PaymentInput,
	type RefundInput,
} from './GenericFunctions';
import { payPlugRequest } from './transport';

const forPaymentCreate = { show: { resource: ['payment'], operation: ['create'] } };

const metadataField: INodeProperties = {
	displayName: 'Metadata',
	name: 'metadata',
	type: 'fixedCollection',
	placeholder: 'Add Metadata',
	typeOptions: { multipleValues: true },
	default: {},
	description: 'Your own key-value data, returned with the object',
	options: [
		{
			displayName: 'Values',
			name: 'values',
			values: [
				{ displayName: 'Key', name: 'key', type: 'string', default: '' },
				{ displayName: 'Value', name: 'value', type: 'string', default: '' },
			],
		},
	],
};

function customerField(displayName: string, name: string, description: string, placeholder: string): INodeProperties {
	return { displayName, name, type: 'string', required: true, default: '', placeholder, description, displayOptions: forPaymentCreate };
}

export class PayPlug implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'PayPlug',
		name: 'payPlug',
		icon: { light: 'file:payplug.svg', dark: 'file:payplug.dark.svg' },
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["operation"] + " " + $parameter["resource"]}}',
		description: 'Create, check, cancel and refund card payments with PayPlug (unofficial)',
		defaults: {
			name: 'PayPlug',
		},
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: CREDENTIAL_NAME, required: true }],
		properties: [
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [
					{ name: 'Payment', value: 'payment' },
					{ name: 'Refund', value: 'refund' },
				],
				default: 'payment',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['payment'] } },
				options: [
					{ name: 'Abort', value: 'abort', action: 'Abort a payment', description: 'Cancel a payment that is not paid yet' },
					{ name: 'Create', value: 'create', action: 'Create a payment', description: 'Create a payment and get its payment page link' },
					{ name: 'Get', value: 'get', action: 'Get a payment', description: 'Get a payment and whether it is paid' },
				],
				default: 'create',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['refund'] } },
				options: [
					{ name: 'Create', value: 'create', action: 'Create a refund', description: 'Refund a payment in full or in part' },
					{ name: 'Get', value: 'get', action: 'Get a refund', description: 'Get a refund of a payment' },
				],
				default: 'create',
			},
			{
				displayName: 'Amount (EUR)',
				name: 'amount',
				type: 'number',
				required: true,
				typeOptions: { minValue: 0.3, maxValue: 20000, numberPrecision: 2 },
				displayOptions: forPaymentCreate,
				default: 1,
				description: 'Amount in euros, from 0.30 to 20,000. Sent to PayPlug in cents.',
			},
			customerField('Email', 'email', "The customer's email address", 'name@email.com'),
			customerField('First Name', 'firstName', "The customer's first name (up to 100 characters)", 'John'),
			customerField('Last Name', 'lastName', "The customer's last name (up to 100 characters)", 'Watson'),
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add Option',
				displayOptions: forPaymentCreate,
				default: {},
				options: [
					{ displayName: 'Address Line 1', name: 'address1', type: 'string', default: '' },
					{ displayName: 'Address Line 2', name: 'address2', type: 'string', default: '' },
					{
						displayName: 'Cancel URL',
						name: 'cancelUrl',
						type: 'string',
						default: '',
						placeholder: 'https://example.com/payment/cancel',
						description: 'Where the customer goes after clicking "Cancel" on the payment page',
					},
					{ displayName: 'City', name: 'city', type: 'string', default: '' },
					{
						displayName: 'Country Code',
						name: 'country',
						type: 'string',
						default: '',
						placeholder: 'FR',
						description: 'Two-letter ISO 3166 country code',
					},
					{
						displayName: 'Delivery Type',
						name: 'deliveryType',
						type: 'options',
						options: [
							{ name: 'Digital Goods', value: 'DIGITAL_GOODS' },
							{ name: 'New Address', value: 'NEW' },
							{ name: 'Other', value: 'OTHER' },
							{ name: 'Ship to Billing Address', value: 'BILLING' },
							{ name: 'Ship to Store', value: 'SHIP_TO_STORE' },
							{ name: 'Travel or Event', value: 'TRAVEL_OR_EVENT' },
							{ name: 'Verified Address', value: 'VERIFIED' },
						],
						default: 'BILLING',
						description: 'How the order is delivered. The shipping details use the customer details above.',
					},
					{
						displayName: 'Description',
						name: 'description',
						type: 'string',
						default: '',
						description: 'Shown to the customer (up to 80 characters)',
					},
					{
						displayName: 'Force 3-D Secure',
						name: 'force3ds',
						type: 'boolean',
						default: false,
						description: 'Whether to always ask for 3-D Secure; otherwise PayPlug decides',
					},
					{
						displayName: 'Language',
						name: 'language',
						type: 'options',
						options: [
							{ name: 'English', value: 'en' },
							{ name: 'French', value: 'fr' },
							{ name: 'Italian', value: 'it' },
						],
						default: 'fr',
						description: 'Language of the payment page',
					},
					metadataField,
					{
						displayName: 'Mobile Phone Number',
						name: 'mobilePhoneNumber',
						type: 'string',
						default: '',
						placeholder: '+33612345678',
						description: 'International format (E.164). Needed to send the link by SMS.',
					},
					{
						displayName: 'Notification URL',
						name: 'notificationUrl',
						type: 'string',
						default: '',
						placeholder: 'https://your-n8n.example/webhook/…/webhook',
						description: "Where PayPlug posts updates about this payment and its refunds. Paste the PayPlug Trigger node's Production URL here.",
					},
					{ displayName: 'Postcode', name: 'postcode', type: 'string', default: '' },
					{
						displayName: 'Return URL',
						name: 'returnUrl',
						type: 'string',
						default: '',
						placeholder: 'https://example.com/payment/done',
						description: 'Where the customer goes after the payment page, paid or not',
					},
					{
						displayName: 'Send Link By',
						name: 'sentBy',
						type: 'options',
						options: [
							{ name: 'Email (Sent by PayPlug)', value: 'EMAIL' },
							{ name: 'SMS (Sent by PayPlug)', value: 'SMS' },
							{ name: 'Other (You Send It)', value: 'OTHER' },
						],
						default: 'EMAIL',
						description: 'Makes the payment link last 7 days instead of 15 minutes',
					},
					{
						displayName: 'Title',
						name: 'title',
						type: 'options',
						options: [
							{ name: 'Miss', value: 'miss' },
							{ name: 'Mr', value: 'mr' },
							{ name: 'Mrs', value: 'mrs' },
						],
						default: 'mr',
					},
				],
			},
			{
				displayName: 'Payment ID',
				name: 'paymentId',
				type: 'string',
				required: true,
				displayOptions: { show: { resource: ['payment'], operation: ['get', 'abort'] } },
				default: '',
				placeholder: 'pay_5iHMDxy4ABR4YBVW4UscIn',
			},
			{
				displayName: 'Payment ID',
				name: 'paymentId',
				type: 'string',
				required: true,
				displayOptions: { show: { resource: ['refund'] } },
				default: '',
				placeholder: 'pay_5iHMDxy4ABR4YBVW4UscIn',
				description: 'The payment the refund belongs to',
			},
			{
				displayName: 'Refund ID',
				name: 'refundId',
				type: 'string',
				required: true,
				displayOptions: { show: { resource: ['refund'], operation: ['get'] } },
				default: '',
				placeholder: 're_3NxGqPfSGMHQgLSZH0Mv3B',
			},
			{
				displayName: 'Options',
				name: 'refundOptions',
				type: 'collection',
				placeholder: 'Add Option',
				displayOptions: { show: { resource: ['refund'], operation: ['create'] } },
				default: {},
				options: [
					{
						displayName: 'Amount (EUR)',
						name: 'amount',
						type: 'number',
						typeOptions: { minValue: 0.1, numberPrecision: 2 },
						default: 1,
						description: 'Amount to refund in euros (at least 0.10). Leave out to refund the whole payment.',
					},
					metadataField,
				],
			},
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const results: INodeExecutionData[] = [];

		for (let i = 0; i < items.length; i++) {
			try {
				const resource = this.getNodeParameter('resource', i) as string;
				const operation = this.getNodeParameter('operation', i) as string;
				const local = <T>(build: () => T): T => {
					try {
						return build();
					} catch (error) {
						throw new NodeOperationError(this.getNode(), error as Error, { itemIndex: i });
					}
				};

				let json: IDataObject;
				if (resource === 'payment' && operation === 'create') {
					const body = local(() =>
						buildPaymentBody({
							amount: this.getNodeParameter('amount', i) as number,
							email: this.getNodeParameter('email', i) as string,
							firstName: this.getNodeParameter('firstName', i) as string,
							lastName: this.getNodeParameter('lastName', i) as string,
							options: this.getNodeParameter('options', i, {}) as PaymentInput['options'],
						}),
					);
					const response = await payPlugRequest.call(this, 'POST', '/v1/payments', body);
					json = local(() => shapePayment(response));
				} else if (resource === 'payment' && (operation === 'get' || operation === 'abort')) {
					const path = local(() => paymentPath(this.getNodeParameter('paymentId', i)));
					const response =
						operation === 'get'
							? await payPlugRequest.call(this, 'GET', path)
							: await payPlugRequest.call(this, 'PATCH', path, { aborted: true });
					json = local(() => shapePayment(response));
				} else if (resource === 'refund' && operation === 'create') {
					const paymentId = this.getNodeParameter('paymentId', i);
					const path = local(() => `${paymentPath(paymentId)}/refunds`);
					const body = local(() => buildRefundBody(this.getNodeParameter('refundOptions', i, {}) as RefundInput));
					const response = await payPlugRequest.call(this, 'POST', path, body);
					// PayPlug may answer 202 (accepted, still processing) without a refund
					// object. Errors were thrown already, so report it as accepted: failing
					// here would invite a retry and a second refund.
					json =
						typeof response === 'object' && response !== null && (response as IDataObject).object === 'refund'
							? (response as IDataObject)
							: { accepted: true, payment_id: String(paymentId).trim(), response: (response ?? null) as IDataObject };
				} else if (resource === 'refund' && operation === 'get') {
					const path = local(() => refundPath(this.getNodeParameter('paymentId', i), this.getNodeParameter('refundId', i)));
					const response = await payPlugRequest.call(this, 'GET', path);
					json = local(() => checkObject(response, 'refund'));
				} else {
					throw new NodeOperationError(this.getNode(), `Unknown operation "${resource} ${operation}"`, { itemIndex: i });
				}
				results.push({ json, pairedItem: { item: i } });
			} catch (error) {
				if (this.continueOnFail()) {
					const json: IDataObject = { error: (error as Error).message };
					const description = (error as NodeApiError).description;
					if (typeof description === 'string' && description !== '') json.description = description;
					results.push({ json, pairedItem: { item: i } });
					continue;
				}
				// Both constructors hand back an error that is already of their type.
				if (error instanceof NodeApiError) {
					error.context.itemIndex = i;
					throw new NodeApiError(this.getNode(), error as unknown as JsonObject);
				}
				throw new NodeOperationError(this.getNode(), error as Error, { itemIndex: i });
			}
		}
		return [results];
	}
}
