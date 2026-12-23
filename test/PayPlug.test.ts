import { NodeApiError, NodeOperationError, type IExecuteFunctions, type JsonObject } from 'n8n-workflow';
import { describe, expect, it, vi } from 'vitest';
import { PayPlug } from '../nodes/PayPlug/PayPlug.node';

const node = { name: 'PayPlug', type: 'n8n-nodes-payplug.payPlug', typeVersion: 1, position: [0, 0] as [number, number], parameters: {} };

// n8n core wraps every failed authenticated request in a NodeApiError around the axios error.
const httpError = (status: number, data: unknown) => async () => {
	const axiosError = Object.assign(new Error(`Request failed with status code ${status}`), {
		isAxiosError: true,
		response: { status, data },
	});
	throw new NodeApiError(node, axiosError as unknown as JsonObject);
};

function run(params: Record<string, unknown>, request: () => Promise<unknown>, continueOnFail = false) {
	const http = vi.fn(request);
	const ctx = {
		getInputData: () => [{ json: {} }],
		getNodeParameter: (name: string, _i: number, fallback?: unknown) => params[name] ?? fallback,
		getNode: () => node,
		continueOnFail: () => continueOnFail,
		helpers: { httpRequestWithAuthentication: http },
	} as unknown as IExecuteFunctions;
	return { result: new PayPlug().execute.call(ctx), http };
}

const create = {
	resource: 'payment',
	operation: 'create',
	amount: 33,
	email: 'john@example.net',
	firstName: 'John',
	lastName: 'Watson',
	options: { notificationUrl: 'https://n8n.example/webhook/x/webhook' },
};

const payment = {
	id: 'pay_1',
	object: 'payment',
	is_paid: false,
	hosted_payment: { payment_url: 'https://secure.payplug.com/pay/test/x' },
};

describe('PayPlug node: payment', () => {
	it('creates a payment and returns it with payment_url and paid', async () => {
		const { result, http } = run(create, async () => payment);
		const [[item]] = await result;
		expect(item).toEqual({
			json: { ...payment, paid: false, payment_url: 'https://secure.payplug.com/pay/test/x' },
			pairedItem: { item: 0 },
		});
		expect(http).toHaveBeenCalledWith('payPlugApi', {
			method: 'POST',
			url: 'https://api.payplug.com/v1/payments',
			json: true,
			body: expect.objectContaining({ amount: 3300, currency: 'EUR', notification_url: 'https://n8n.example/webhook/x/webhook' }),
		});
	});

	it('stops on invalid input before calling PayPlug', async () => {
		const { result, http } = run({ ...create, amount: 0.1 }, async () => payment);
		await expect(result).rejects.toThrow(NodeOperationError);
		await expect(result).rejects.toThrow(/0\.30/);
		expect(http).not.toHaveBeenCalled();
	});

	it("shows PayPlug's message and details", async () => {
		const { result } = run(
			create,
			httpError(400, {
				object: 'error',
				message: 'Wrong or missing parameters (see details).',
				details: { billing: { email: 'Invalid email.' } },
			}),
		);
		await expect(result).rejects.toMatchObject({
			message: 'PayPlug: Wrong or missing parameters (see details).',
			description: 'billing.email: Invalid email.',
			httpCode: '400',
			context: expect.objectContaining({ itemIndex: 0 }),
		});
	});

	it('shows a rejected key clearly, without repeating the message', async () => {
		const { result } = run(create, httpError(401, { object: 'error', message: 'Invalid key.', id: 'err_1' }));
		await expect(result).rejects.toMatchObject({ message: 'PayPlug: Invalid key.', description: 'PayPlug error ID: err_1' });
	});

	it('passes on network errors', async () => {
		const { result } = run(create, async () => {
			throw new Error('socket hang up');
		});
		await expect(result).rejects.toThrow(NodeApiError);
	});

	it('gets a payment', async () => {
		const { result, http } = run({ resource: 'payment', operation: 'get', paymentId: 'pay_1' }, async () => ({
			...payment,
			is_paid: true,
		}));
		const [[item]] = await result;
		expect(item.json.paid).toBe(true);
		expect(http.mock.calls[0][1]).toMatchObject({ method: 'GET', url: 'https://api.payplug.com/v1/payments/pay_1' });
	});

	it('aborts a payment', async () => {
		const { result, http } = run({ resource: 'payment', operation: 'abort', paymentId: 'pay_1' }, async () => payment);
		await result;
		expect(http.mock.calls[0][1]).toMatchObject({
			method: 'PATCH',
			url: 'https://api.payplug.com/v1/payments/pay_1',
			body: { aborted: true },
		});
	});

	it('rejects an empty payment ID before calling PayPlug', async () => {
		const { result, http } = run({ resource: 'payment', operation: 'get', paymentId: ' ' }, async () => payment);
		await expect(result).rejects.toThrow(/payment ID/);
		expect(http).not.toHaveBeenCalled();
	});

	it('returns the error on the item when continue on fail is on', async () => {
		const { result } = run({ ...create, amount: 0.1 }, async () => payment, true);
		const [[item]] = await result;
		expect(item.json.error).toMatch(/0\.30/);
	});

	it('keeps the parameter details with continue on fail', async () => {
		const { result } = run(
			create,
			httpError(400, { object: 'error', message: 'Wrong or missing parameters (see details).', details: { amount: 'Too low.' } }),
			true,
		);
		const [[item]] = await result;
		expect(item.json).toEqual({ error: 'PayPlug: Wrong or missing parameters (see details).', description: 'amount: Too low.' });
	});
});

describe('PayPlug node: refund', () => {
	const refund = { id: 're_1', object: 'refund', payment_id: 'pay_1', amount: 308 };

	it('creates a partial refund', async () => {
		const { result, http } = run(
			{ resource: 'refund', operation: 'create', paymentId: 'pay_1', refundOptions: { amount: 3.08 } },
			async () => refund,
		);
		const [[item]] = await result;
		expect(item.json).toEqual(refund);
		expect(http.mock.calls[0][1]).toMatchObject({
			method: 'POST',
			url: 'https://api.payplug.com/v1/payments/pay_1/refunds',
			body: { amount: 308 },
		});
	});

	it('creates a full refund when no amount is set', async () => {
		const { result, http } = run({ resource: 'refund', operation: 'create', paymentId: 'pay_1', refundOptions: {} }, async () => refund);
		await result;
		expect(http.mock.calls[0][1]).toMatchObject({ body: {} });
	});

	it('reports an accepted refund that PayPlug is still processing (HTTP 202) instead of failing', async () => {
		const { result } = run({ resource: 'refund', operation: 'create', paymentId: 'pay_1', refundOptions: {} }, async () => ({}));
		const [[item]] = await result;
		expect(item.json).toEqual({ accepted: true, payment_id: 'pay_1', response: {} });
	});

	it('still fails on an error body when creating a refund', async () => {
		const { result } = run(
			{ resource: 'refund', operation: 'create', paymentId: 'pay_1', refundOptions: {} },
			httpError(400, { object: 'error', message: 'Refund not allowed.' }),
		);
		await expect(result).rejects.toThrow('PayPlug: Refund not allowed.');
	});

	it('gets a refund', async () => {
		const { result, http } = run({ resource: 'refund', operation: 'get', paymentId: 'pay_1', refundId: 're_1' }, async () => refund);
		await result;
		expect(http.mock.calls[0][1]).toMatchObject({ method: 'GET', url: 'https://api.payplug.com/v1/payments/pay_1/refunds/re_1' });
	});

	it('rejects an unexpected answer', async () => {
		const { result } = run({ resource: 'refund', operation: 'get', paymentId: 'pay_1', refundId: 're_1' }, async () => ({ object: 'payment' }));
		await expect(result).rejects.toThrow(/unexpected/);
	});
});
