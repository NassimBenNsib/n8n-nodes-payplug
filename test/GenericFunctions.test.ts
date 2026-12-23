import { describe, expect, it } from 'vitest';
import {
	buildPaymentBody,
	buildRefundBody,
	errorBody,
	errorMessage,
	paymentPath,
	refundPath,
	shapePayment,
	toCents,
	type PaymentInput,
} from '../nodes/PayPlug/GenericFunctions';

const input = (overrides: Partial<PaymentInput> = {}): PaymentInput => ({
	amount: 33,
	email: 'john@example.net',
	firstName: 'John',
	lastName: 'Watson',
	options: {},
	...overrides,
});

describe('toCents', () => {
	it('converts euros to cents exactly', () => {
		expect(toCents(33)).toBe(3300);
		expect(toCents(42.07)).toBe(4207);
		expect(toCents(0.3)).toBe(30);
		expect(toCents(19.99)).toBe(1999);
		expect(toCents('12.5')).toBe(1250);
	});
	it('rounds the floating-point noise of computed amounts', () => {
		expect(toCents(0.1 + 0.2)).toBe(30);
		expect(toCents(1.1 * 3)).toBe(330);
		expect(toCents(19.99 * 3)).toBe(5997);
	});
	it('still rejects real third decimals from expressions', () => {
		expect(() => toCents(100 / 3)).toThrow(/2 decimals/);
	});
	it('reads only plain decimal strings', () => {
		expect(() => toCents('0x10')).toThrow(/number/);
		expect(() => toCents('1e3')).toThrow(/number/);
		expect(() => toCents('1.234')).toThrow(/2 decimals/);
		expect(toCents('7')).toBe(700);
	});
	it('rejects more than 2 decimals and non-numbers', () => {
		expect(() => toCents(1.005)).toThrow(/2 decimals/);
		expect(() => toCents(Number.NaN)).toThrow(/number/);
		expect(() => toCents('abc')).toThrow(/number/);
	});
});

describe('buildPaymentBody', () => {
	it('builds the minimal PayPlug body with shipping copied from billing', () => {
		expect(buildPaymentBody(input())).toEqual({
			amount: 3300,
			currency: 'EUR',
			billing: { first_name: 'John', last_name: 'Watson', email: 'john@example.net' },
			shipping: { first_name: 'John', last_name: 'Watson', email: 'john@example.net', delivery_type: 'BILLING' },
		});
	});

	it('maps every option', () => {
		const body = buildPaymentBody(
			input({
				options: {
					title: 'mr',
					mobilePhoneNumber: '+33612345678',
					address1: '221B Baker Street',
					address2: 'Flat 2',
					postcode: 'NW16XE',
					city: 'London',
					country: 'gb',
					language: 'en',
					deliveryType: 'DIGITAL_GOODS',
					returnUrl: 'https://shop.example/ok',
					cancelUrl: 'https://shop.example/cancel',
					notificationUrl: 'https://n8n.example/webhook/x/webhook',
					sentBy: 'SMS',
					description: 'Order 42',
					force3ds: true,
					metadata: { values: [{ key: 'order_id', value: '42' }] },
				},
			}),
		);
		expect(body).toEqual({
			amount: 3300,
			currency: 'EUR',
			billing: {
				title: 'mr',
				first_name: 'John',
				last_name: 'Watson',
				email: 'john@example.net',
				mobile_phone_number: '+33612345678',
				address1: '221B Baker Street',
				address2: 'Flat 2',
				postcode: 'NW16XE',
				city: 'London',
				country: 'GB',
				language: 'en',
			},
			shipping: {
				title: 'mr',
				first_name: 'John',
				last_name: 'Watson',
				email: 'john@example.net',
				mobile_phone_number: '+33612345678',
				address1: '221B Baker Street',
				address2: 'Flat 2',
				postcode: 'NW16XE',
				city: 'London',
				country: 'GB',
				language: 'en',
				delivery_type: 'DIGITAL_GOODS',
			},
			hosted_payment: { return_url: 'https://shop.example/ok', cancel_url: 'https://shop.example/cancel', sent_by: 'SMS' },
			notification_url: 'https://n8n.example/webhook/x/webhook',
			description: 'Order 42',
			force_3ds: true,
			metadata: { order_id: '42' },
		});
	});

	it.each([0.29, 20_000.01, 0])('rejects amount %s', (amount) => {
		expect(() => buildPaymentBody(input({ amount }))).toThrow(/0\.30 and 20,000/);
	});

	it('accepts the amount limits', () => {
		expect(buildPaymentBody(input({ amount: 0.3 })).amount).toBe(30);
		expect(buildPaymentBody(input({ amount: 20_000 })).amount).toBe(2_000_000);
	});

	it('checks the customer fields', () => {
		expect(() => buildPaymentBody(input({ email: 'nope' }))).toThrow(/email/i);
		expect(() => buildPaymentBody(input({ firstName: '' }))).toThrow(/first name/i);
		expect(() => buildPaymentBody(input({ lastName: 'x'.repeat(101) }))).toThrow(/last name/i);
		expect(() => buildPaymentBody(input({ options: { postcode: 'x'.repeat(17) } }))).toThrow(/postcode/i);
		expect(() => buildPaymentBody(input({ options: { country: 'France' } }))).toThrow(/country/i);
		expect(() => buildPaymentBody(input({ options: { mobilePhoneNumber: '0612345678' } }))).toThrow(/phone/i);
		expect(() => buildPaymentBody(input({ options: { language: 'de' } }))).toThrow(/language/i);
	});

	it('checks URLs and the description', () => {
		expect(() => buildPaymentBody(input({ options: { returnUrl: 'shop.example' } }))).toThrow(/return url/i);
		expect(() => buildPaymentBody(input({ options: { notificationUrl: 'ftp://x' } }))).toThrow(/notification url/i);
		expect(() => buildPaymentBody(input({ options: { description: 'x'.repeat(81) } }))).toThrow(/description.*80/i);
	});

	it('needs a mobile number to send the link by SMS', () => {
		expect(() => buildPaymentBody(input({ options: { sentBy: 'SMS' } }))).toThrow(/mobile phone/i);
		expect(buildPaymentBody(input({ options: { sentBy: 'EMAIL' } })).hosted_payment).toEqual({ sent_by: 'EMAIL' });
	});

	it('accepts metadata keys named like object built-ins', () => {
		expect(
			buildPaymentBody(input({ options: { metadata: { values: [{ key: 'constructor', value: '1' }, { key: 'toString', value: '2' }] } } }))
				.metadata,
		).toEqual({ constructor: '1', toString: '2' });
	});

	it('skips empty metadata keys and rejects duplicates', () => {
		expect(buildPaymentBody(input({ options: { metadata: { values: [{ key: ' ', value: 'x' }] } } }))).not.toHaveProperty(
			'metadata',
		);
		expect(() =>
			buildPaymentBody(input({ options: { metadata: { values: [{ key: 'a', value: '1' }, { key: 'a', value: '2' }] } } })),
		).toThrow(/metadata.*"a"/i);
	});
});

describe('buildRefundBody', () => {
	it('refunds everything when no amount is given', () => {
		expect(buildRefundBody({})).toEqual({});
	});
	it('converts a partial amount and adds metadata', () => {
		expect(buildRefundBody({ amount: 3.08, metadata: { values: [{ key: 'reason', value: 'broken' }] } })).toEqual({
			amount: 308,
			metadata: { reason: 'broken' },
		});
	});
	it('rejects less than 0.10 EUR', () => {
		expect(() => buildRefundBody({ amount: 0.09 })).toThrow(/0\.10/);
	});
});

describe('paths', () => {
	it('encodes IDs', () => {
		expect(paymentPath(' pay_5iHMDxy4 ')).toBe('/v1/payments/pay_5iHMDxy4');
		expect(paymentPath('a/b')).toBe('/v1/payments/a%2Fb');
		expect(refundPath('pay_1', 're_2')).toBe('/v1/payments/pay_1/refunds/re_2');
	});
	it.each(['', ' ', '.', '..'])('rejects %j', (id) => {
		expect(() => paymentPath(id)).toThrow(/payment ID/);
		expect(() => refundPath('pay_1', id)).toThrow(/refund ID/);
	});
});

describe('shapePayment', () => {
	it('adds paid and the payment URL', () => {
		expect(
			shapePayment({ id: 'pay_1', object: 'payment', is_paid: true, hosted_payment: { payment_url: 'https://secure.payplug.com/pay/x' } }),
		).toMatchObject({ paid: true, payment_url: 'https://secure.payplug.com/pay/x' });
		expect(shapePayment({ id: 'pay_1', object: 'payment', is_paid: false }).paid).toBe(false);
	});
	it('rejects other objects', () => {
		expect(() => shapePayment({ object: 'error', message: 'x' })).toThrow(/unexpected/i);
		expect(() => shapePayment('x')).toThrow(/unexpected/i);
	});
});

describe('errorMessage', () => {
	it('uses the message and flattens the details', () => {
		expect(
			errorMessage({
				object: 'error',
				message: 'Wrong or missing parameters (see details).',
				details: { amount: 'The minimum amount is 1 EUR.', customer: { first_name: 'Too long.' } },
			}),
		).toEqual({
			message: 'PayPlug: Wrong or missing parameters (see details).',
			description: 'amount: The minimum amount is 1 EUR.\ncustomer.first_name: Too long.',
		});
		expect(errorMessage({ object: 'error', message: 'The API key you provided is not valid.' })).toEqual({
			message: 'PayPlug: The API key you provided is not valid.',
			description: undefined,
		});
	});
	it('returns undefined for non-error bodies', () => {
		expect(errorMessage({ object: 'payment' })).toBeUndefined();
		expect(errorMessage(undefined)).toBeUndefined();
	});
});

describe('errorBody', () => {
	it('finds the body in the usual error shapes', () => {
		const body = { object: 'error', message: 'x' };
		expect(errorBody({ response: { data: body } })).toEqual(body);
		expect(errorBody({ cause: { response: { data: body } } })).toEqual(body);
		expect(errorBody({ cause: { error: JSON.stringify(body) } })).toEqual(body);
		expect(errorBody(new Error('socket hang up'))).toBeUndefined();
	});
});
