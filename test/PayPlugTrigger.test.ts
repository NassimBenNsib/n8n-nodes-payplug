import { NodeApiError, type IWebhookFunctions, type JsonObject } from 'n8n-workflow';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PayPlugTrigger } from '../nodes/PayPlugTrigger/PayPlugTrigger.node';

let res: { status: ReturnType<typeof vi.fn>; end: ReturnType<typeof vi.fn> };
const node = { name: 'PayPlug Trigger', type: 'n8n-nodes-payplug.payPlugTrigger', typeVersion: 1, position: [0, 0] as [number, number], parameters: {} };

type Options = { events?: string[]; onlyPaid?: boolean; rawBody?: string };

function run(body: unknown, lookup: () => Promise<unknown> = paidPayment, { events = ['payment', 'refund'], onlyPaid = false, rawBody }: Options = {}) {
	const http = vi.fn(lookup);
	const ctx = {
		getRequestObject: () => (rawBody === undefined ? { body } : { body: {}, rawBody: Buffer.from(rawBody) }),
		getResponseObject: () => res,
		getNodeParameter: (name: string) => (name === 'events' ? events : name === 'options' ? { onlyPaid } : undefined),
		getNode: () => node,
		helpers: {
			httpRequestWithAuthentication: http,
			returnJsonArray: (data: object | object[]) => (Array.isArray(data) ? data : [data]).map((json) => ({ json })),
		},
	} as unknown as IWebhookFunctions;
	return { result: new PayPlugTrigger().webhook.call(ctx), http };
}

const paymentNotification = { id: 'pay_5iHMDxy4', object: 'payment', is_live: false };
const refundNotification = { id: 're_3NxGqPf', payment_id: 'pay_5iHMDxy4', object: 'refund', is_live: false };
const paidPayment = async () => ({ id: 'pay_5iHMDxy4', object: 'payment', is_live: false, is_paid: true, amount: 3300 });
const unpaidPayment = async () => ({ id: 'pay_5iHMDxy4', object: 'payment', is_live: false, is_paid: false, amount: 3300 });
const refund = async () => ({ id: 're_3NxGqPf', payment_id: 'pay_5iHMDxy4', object: 'refund', is_live: false, amount: 308 });
const httpError = (status: number, data: unknown) => async () => {
	const axiosError = Object.assign(new Error('fail'), { isAxiosError: true, response: { status, data } });
	throw new NodeApiError(node, axiosError as unknown as JsonObject);
};

function expectIgnored(result: Awaited<ReturnType<typeof run>['result']>) {
	expect(res.status).toHaveBeenCalledWith(200);
	expect(res.end).toHaveBeenCalled();
	expect(result.noWebhookResponse).toBe(true);
	expect(result.workflowData).toBeUndefined();
}

beforeEach(() => {
	res = { status: vi.fn(), end: vi.fn() };
	res.status.mockReturnValue(res);
});

describe('PayPlugTrigger', () => {
	it('looks the payment up and starts the workflow with what PayPlug returns', async () => {
		const { result, http } = run(paymentNotification);
		const data = await result;
		expect(http.mock.calls[0][1]).toMatchObject({ method: 'GET', url: 'https://api.payplug.com/v1/payments/pay_5iHMDxy4' });
		expect(data.workflowData?.[0][0].json).toMatchObject({
			id: 'pay_5iHMDxy4',
			object: 'payment',
			is_paid: true,
			paid: true,
			amount: 3300,
			received_notification: paymentNotification,
		});
	});

	it('looks refunds up under their payment', async () => {
		const { result, http } = run(refundNotification, refund);
		const data = await result;
		expect(http.mock.calls[0][1]).toMatchObject({ url: 'https://api.payplug.com/v1/payments/pay_5iHMDxy4/refunds/re_3NxGqPf' });
		expect(data.workflowData?.[0][0].json).toMatchObject({ object: 'refund', amount: 308, received_notification: refundNotification });
	});

	it("keeps PayPlug's own notification field of the payment", async () => {
		const data = await run(paymentNotification, async () => ({
			...(await paidPayment()),
			notification: { url: 'https://n8n.example/webhook', response_code: 200 },
		})).result;
		expect(data.workflowData?.[0][0].json.notification).toEqual({ url: 'https://n8n.example/webhook', response_code: 200 });
	});

	it('does not pass on an unchecked payment_id for payments', async () => {
		const data = await run({ ...paymentNotification, payment_id: 'anything' }).result;
		expect(data.workflowData?.[0][0].json.received_notification).toEqual(paymentNotification);
	});

	it('reads the raw body when n8n did not parse it', async () => {
		const data = await run(undefined, paidPayment, { rawBody: JSON.stringify(paymentNotification) }).result;
		expect(data.workflowData?.[0][0].json).toMatchObject({ paid: true });
	});

	it('reads a JSON string body', async () => {
		const data = await run(JSON.stringify(paymentNotification)).result;
		expect(data.workflowData?.[0][0].json).toMatchObject({ paid: true });
	});

	it.each([
		undefined,
		'not json',
		{},
		{ id: 'pay_1', object: 'installment_plan' },
		{ id: '../x', object: 'payment' },
		{ id: `pay_${'a'.repeat(65)}`, object: 'payment' },
		{ id: 're_1', object: 'refund' },
		{ id: 'pay_1', object: 'refund', payment_id: 'pay_2' },
	])('ignores %j without calling PayPlug', async (body) => {
		const { result, http } = run(body);
		expectIgnored(await result);
		expect(http).not.toHaveBeenCalled();
	});

	it('ignores objects PayPlug does not know', async () => {
		expectIgnored(await run(paymentNotification, httpError(404, { object: 'error', message: 'Not found' })).result);
	});

	it('ignores a notification that does not match the object PayPlug returns', async () => {
		expectIgnored(await run({ ...paymentNotification, is_live: true }).result);
		expectIgnored(await run({ ...refundNotification, payment_id: 'pay_other' }, refund).result);
	});

	it('filters events and unpaid payments', async () => {
		expectIgnored(await run(refundNotification, refund, { events: ['payment'] }).result);
		expectIgnored(await run(paymentNotification, unpaidPayment, { onlyPaid: true }).result);
		expect((await run(refundNotification, refund, { onlyPaid: true }).result).workflowData).toHaveLength(1);
	});

	it('fails (HTTP 500) when PayPlug cannot answer, so the error is visible', async () => {
		await expect(run(paymentNotification, async () => Promise.reject(new Error('socket hang up'))).result).rejects.toThrow(
			NodeApiError,
		);
		await expect(
			run(paymentNotification, httpError(401, { object: 'error', message: 'The API key you provided is not valid.' })).result,
		).rejects.toThrow('PayPlug: The API key you provided is not valid.');
	});
});
