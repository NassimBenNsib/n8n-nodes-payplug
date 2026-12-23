import {
	NodeApiError,
	NodeConnectionTypes,
	type IDataObject,
	type IHookFunctions,
	type INodeType,
	type INodeTypeDescription,
	type IWebhookFunctions,
	type IWebhookResponseData,
	type JsonObject,
} from 'n8n-workflow';
import { checkObject, CREDENTIAL_NAME, paymentPath, refundPath, shapePayment } from '../PayPlug/GenericFunctions';
import { payPlugRequest } from '../PayPlug/transport';

const PAYMENT_ID = /^pay_[A-Za-z0-9]{1,64}$/;
const REFUND_ID = /^re_[A-Za-z0-9]{1,64}$/;

function readBody(body: unknown): IDataObject {
	if (typeof body === 'string') {
		try {
			const parsed: unknown = JSON.parse(body);
			return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as IDataObject) : {};
		} catch {
			return {};
		}
	}
	return typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as IDataObject) : {};
}

function idOf(value: unknown): string {
	return typeof value === 'string' ? value.trim() : '';
}

export class PayPlugTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'PayPlug Trigger',
		name: 'payPlugTrigger',
		icon: { light: 'file:payplug.svg', dark: 'file:payplug.dark.svg' },
		group: ['trigger'],
		version: 1,
		subtitle: '={{$parameter["events"].join(", ")}}',
		description: 'Starts the workflow when PayPlug reports a payment or refund update (unofficial)',
		defaults: {
			name: 'PayPlug Trigger',
		},
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: CREDENTIAL_NAME, required: true }],
		webhooks: [
			{
				name: 'default',
				httpMethod: 'POST',
				responseMode: 'onReceived',
				path: 'webhook',
			},
		],
		properties: [
			{
				displayName:
					"PayPlug takes the notification URL per payment: copy this node's Production URL into the PayPlug node's Create → Options → Notification URL. Refunds of that payment are notified there too. Each notification is checked with PayPlug, using this credential, before the workflow starts.",
				name: 'notice',
				type: 'notice',
				default: '',
			},
			{
				displayName: 'Events',
				name: 'events',
				type: 'multiOptions',
				required: true,
				options: [
					{ name: 'Payment Updated', value: 'payment', description: 'Paid, failed or expired' },
					{ name: 'Refund Created', value: 'refund' },
				],
				default: ['payment', 'refund'],
			},
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				options: [
					{
						displayName: 'Only Paid Payments',
						name: 'onlyPaid',
						type: 'boolean',
						default: false,
						description: 'Whether to skip payment updates where PayPlug reports the payment as not paid (refunds still start the workflow)',
					},
				],
			},
		],
	};

	// PayPlug takes the notification URL per payment, so there is nothing to
	// register, check or remove on PayPlug's side.
	webhookMethods = {
		default: {
			async checkExists(this: IHookFunctions): Promise<boolean> {
				return true;
			},
			async create(this: IHookFunctions): Promise<boolean> {
				return true;
			},
			async delete(this: IHookFunctions): Promise<boolean> {
				return true;
			},
		},
	};

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		const res = this.getResponseObject();
		const ignore = (): IWebhookResponseData => {
			res.status(200).end();
			return { noWebhookResponse: true };
		};

		const request = this.getRequestObject();
		let body = readBody(request.body);
		// Without a JSON content type n8n leaves the body unparsed.
		if (Object.keys(body).length === 0 && request.rawBody) body = readBody(request.rawBody.toString());
		const object = idOf(body.object);
		const id = idOf(body.id);
		const paymentId = idOf(body.payment_id);
		const events = this.getNodeParameter('events', []) as string[];
		if (!events.includes(object)) return ignore();

		let path: string;
		if (object === 'payment' && PAYMENT_ID.test(id)) path = paymentPath(id);
		else if (object === 'refund' && REFUND_ID.test(id) && PAYMENT_ID.test(paymentId)) path = refundPath(paymentId, id);
		else return ignore();

		// The notification is not signed: as PayPlug advises, the object is fetched
		// with this credential, so only this account's objects start the workflow,
		// with the data PayPlug holds now. Other failures answer 500.
		let response: unknown;
		try {
			response = await payPlugRequest.call(this, 'GET', path);
		} catch (error) {
			if ((error as NodeApiError).httpCode === '404') return ignore();
			throw error instanceof NodeApiError ? error : new NodeApiError(this.getNode(), error as JsonObject);
		}

		let found: IDataObject;
		try {
			found = object === 'payment' ? shapePayment(response) : checkObject(response, 'refund');
		} catch (error) {
			throw new NodeApiError(this.getNode(), { message: (error as Error).message } as JsonObject);
		}

		const sameLiveMode = typeof body.is_live !== 'boolean' || body.is_live === found.is_live;
		const sameIds = found.id === id && (object !== 'refund' || found.payment_id === paymentId);
		if (!sameLiveMode || !sameIds) return ignore();

		const { onlyPaid = false } = this.getNodeParameter('options', {}) as { onlyPaid?: boolean };
		if (onlyPaid && object === 'payment' && found.paid !== true) return ignore();

		// Kept apart from PayPlug's own `notification` field of payments.
		const received: IDataObject = { id, object };
		if (object === 'refund') received.payment_id = paymentId;
		if (typeof body.is_live === 'boolean') received.is_live = body.is_live;
		return { workflowData: [this.helpers.returnJsonArray([{ ...found, received_notification: received }])] };
	}
}
