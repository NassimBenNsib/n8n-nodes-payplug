import type { IDataObject } from 'n8n-workflow';

export const CREDENTIAL_NAME = 'payPlugApi';
export const BASE_URL = 'https://api.payplug.com';
export const API_VERSION = '2019-08-06';

export const MIN_PAYMENT_CENTS = 30;
export const MAX_PAYMENT_CENTS = 2_000_000;
export const MIN_REFUND_CENTS = 10;

export const DELIVERY_TYPES = [
	'BILLING',
	'VERIFIED',
	'NEW',
	'SHIP_TO_STORE',
	'DIGITAL_GOODS',
	'TRAVEL_OR_EVENT',
	'OTHER',
] as const;
export const LANGUAGES = ['fr', 'en', 'it'] as const;
export const TITLES = ['mr', 'mrs', 'miss'] as const;
export const SENT_BY = ['EMAIL', 'SMS', 'OTHER'] as const;

type Metadata = { values?: Array<{ key?: string; value?: string }> };

export type PaymentInput = {
	amount: number;
	email: string;
	firstName: string;
	lastName: string;
	options: {
		title?: string;
		mobilePhoneNumber?: string;
		address1?: string;
		address2?: string;
		postcode?: string;
		city?: string;
		country?: string;
		language?: string;
		deliveryType?: string;
		returnUrl?: string;
		cancelUrl?: string;
		notificationUrl?: string;
		sentBy?: string;
		description?: string;
		force3ds?: boolean;
		metadata?: Metadata;
	};
};

export type RefundInput = { amount?: number; metadata?: Metadata };

function fail(message: string): never {
	throw new Error(`PayPlug: ${message}`);
}

/**
 * Euros to cents, exactly, at most 2 decimals. Numbers computed in expressions
 * (0.1 + 0.2) carry floating-point noise, which is rounded away; a real third
 * decimal is refused. Strings must be plain decimals such as "42.07".
 */
export function toCents(value: unknown): number {
	if (typeof value === 'number') {
		if (!Number.isFinite(value)) fail('amount must be a number');
		const cents = value * 100;
		const rounded = Math.round(cents);
		if (Math.abs(cents - rounded) > 1e-6) fail('amount can have at most 2 decimals');
		return rounded;
	}
	const text = String(value ?? '').trim();
	const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text);
	if (!match) fail('amount must be a number');
	const [, sign, whole, decimals = ''] = match;
	if (decimals.length > 2) fail('amount can have at most 2 decimals');
	const cents = Number(whole) * 100 + Number(decimals.padEnd(2, '0'));
	return sign === '-' ? -cents : cents;
}

function text(label: string, value: unknown, max: number, required = false): string {
	const trimmed = String(value ?? '').trim();
	if (required && trimmed === '') fail(`${label} is required`);
	if (trimmed.length > max) fail(`${label} must be at most ${max} characters`);
	return trimmed;
}

function oneOf(label: string, value: string, allowed: readonly string[]): string {
	if (!allowed.includes(value)) fail(`${label} must be one of ${allowed.join(', ')} (got "${value}")`);
	return value;
}

function url(label: string, value: unknown): string {
	const trimmed = String(value ?? '').trim();
	if (!/^https?:\/\/\S+$/i.test(trimmed)) fail(`${label} must start with http:// or https://`);
	return trimmed;
}

function metadataObject(metadata: Metadata | undefined): IDataObject | undefined {
	const result: IDataObject = {};
	for (const entry of metadata?.values ?? []) {
		const key = String(entry.key ?? '').trim();
		if (key === '') continue;
		if (Object.prototype.hasOwnProperty.call(result, key)) fail(`metadata key "${key}" is used twice`);
		Object.defineProperty(result, key, { value: String(entry.value ?? ''), enumerable: true, writable: true, configurable: true });
	}
	return Object.keys(result).length > 0 ? result : undefined;
}

function setIf(target: IDataObject, key: string, value: string) {
	if (value !== '') target[key] = value;
}

export function buildPaymentBody(input: PaymentInput): IDataObject {
	const amount = toCents(input.amount);
	if (amount < MIN_PAYMENT_CENTS || amount > MAX_PAYMENT_CENTS) {
		fail('amount must be between 0.30 and 20,000 EUR');
	}
	const options = input.options ?? {};

	const email = text('email', input.email, 255, true);
	if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail('email is not a valid email address');

	const customer: IDataObject = {};
	if (options.title) customer.title = oneOf('title', options.title, TITLES);
	customer.first_name = text('first name', input.firstName, 100, true);
	customer.last_name = text('last name', input.lastName, 100, true);
	customer.email = email;
	const phone = text('mobile phone number', options.mobilePhoneNumber, 16);
	if (phone !== '' && !/^\+[1-9]\d{6,14}$/.test(phone)) {
		fail('mobile phone number must be in international format, like +33612345678');
	}
	setIf(customer, 'mobile_phone_number', phone);
	setIf(customer, 'address1', text('address line 1', options.address1, 255));
	setIf(customer, 'address2', text('address line 2', options.address2, 255));
	setIf(customer, 'postcode', text('postcode', options.postcode, 16));
	setIf(customer, 'city', text('city', options.city, 100));
	const country = text('country', options.country, 2).toUpperCase();
	if (country !== '' && !/^[A-Z]{2}$/.test(country)) fail('country must be a two-letter code, like FR');
	setIf(customer, 'country', country);
	if (options.language) customer.language = oneOf('language', options.language, LANGUAGES);

	const body: IDataObject = {
		amount,
		currency: 'EUR',
		billing: customer,
		shipping: {
			...customer,
			delivery_type: oneOf('delivery type', options.deliveryType || 'BILLING', DELIVERY_TYPES),
		},
	};

	const hosted: IDataObject = {};
	if (options.returnUrl) hosted.return_url = url('return URL', options.returnUrl);
	if (options.cancelUrl) hosted.cancel_url = url('cancel URL', options.cancelUrl);
	if (options.sentBy) {
		hosted.sent_by = oneOf('send link by', options.sentBy, SENT_BY);
		if (hosted.sent_by === 'SMS' && !customer.mobile_phone_number) {
			fail('sending the link by SMS needs the mobile phone number');
		}
	}
	if (Object.keys(hosted).length > 0) body.hosted_payment = hosted;
	if (options.notificationUrl) body.notification_url = url('notification URL', options.notificationUrl);
	const description = text('description', options.description, 80);
	setIf(body, 'description', description);
	if (options.force3ds === true) body.force_3ds = true;
	const metadata = metadataObject(options.metadata);
	if (metadata) body.metadata = metadata;
	return body;
}

export function buildRefundBody(input: RefundInput): IDataObject {
	const body: IDataObject = {};
	if (input.amount !== undefined && input.amount !== null && String(input.amount).trim() !== '') {
		const amount = toCents(input.amount);
		if (amount < MIN_REFUND_CENTS) fail('a refund must be at least 0.10 EUR');
		body.amount = amount;
	}
	const metadata = metadataObject(input.metadata);
	if (metadata) body.metadata = metadata;
	return body;
}

function segment(label: string, value: unknown): string {
	const id = String(value ?? '').trim();
	if (id === '' || id === '.' || id === '..') fail(`${label} is empty or invalid`);
	return encodeURIComponent(id);
}

export function paymentPath(paymentId: unknown): string {
	return `/v1/payments/${segment('payment ID', paymentId)}`;
}

export function refundPath(paymentId: unknown, refundId: unknown): string {
	return `${paymentPath(paymentId)}/refunds/${segment('refund ID', refundId)}`;
}

function isObject(value: unknown): value is IDataObject {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function shapePayment(body: unknown): IDataObject {
	if (!isObject(body) || body.object !== 'payment') fail('unexpected response');
	const hosted = isObject(body.hosted_payment) ? body.hosted_payment : {};
	return { ...body, paid: body.is_paid === true, payment_url: hosted.payment_url ?? null };
}

export function checkObject(body: unknown, object: string): IDataObject {
	if (!isObject(body) || body.object !== object) fail('unexpected response');
	return body;
}

function flatten(details: unknown, prefix = ''): string[] {
	if (!isObject(details)) return details === undefined || details === null ? [] : [`${prefix}${String(details)}`];
	return Object.entries(details).flatMap(([key, value]) =>
		isObject(value) ? flatten(value, `${prefix}${key}.`) : [`${prefix}${key}: ${String(value)}`],
	);
}

/** PayPlug's own message (and the 400 details) from an error body, if it is one. */
export function errorMessage(body: unknown): { message: string; description: string | undefined } | undefined {
	if (!isObject(body) || body.object !== 'error') return undefined;
	const lines = flatten(body.details);
	if (lines.length === 0 && typeof body.id === 'string' && body.id !== '') lines.push(`PayPlug error ID: ${body.id}`);
	return {
		message: `PayPlug: ${String(body.message ?? 'request refused')}`,
		description: lines.length > 0 ? lines.join('\n') : undefined,
	};
}

function parse(value: unknown): IDataObject | undefined {
	if (isObject(value)) return value;
	if (typeof value === 'string') {
		try {
			const parsed: unknown = JSON.parse(value);
			return isObject(parsed) ? parsed : undefined;
		} catch {
			return undefined;
		}
	}
	return undefined;
}

type ErrorLike = { response?: { data?: unknown; status?: unknown }; error?: unknown; cause?: unknown; httpCode?: unknown };

/** The JSON body carried by an error thrown from an n8n HTTP helper, if any. */
export function errorBody(error: unknown): IDataObject | undefined {
	let current: unknown = error;
	for (let depth = 0; depth < 4 && isObject(current); depth++) {
		const candidate = current as ErrorLike;
		const found = parse(candidate.response?.data) ?? parse(candidate.error);
		if (found) return found;
		current = candidate.cause;
	}
	return undefined;
}

/** The HTTP status of an error thrown from an n8n HTTP helper, if known. */
export function errorStatus(error: unknown): number | undefined {
	let current: unknown = error;
	for (let depth = 0; depth < 4 && isObject(current); depth++) {
		const candidate = current as ErrorLike;
		const status = Number(candidate.httpCode ?? candidate.response?.status);
		if (Number.isInteger(status) && status > 0) return status;
		current = candidate.cause;
	}
	return undefined;
}
