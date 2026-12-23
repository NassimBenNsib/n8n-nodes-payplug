import { describe, expect, it } from 'vitest';
import { PayPlugApi } from '../credentials/PayPlugApi.credentials';

describe('PayPlugApi credential', () => {
	const credential = new PayPlugApi();

	it('sends the key as a Bearer token with the API version', () => {
		expect(credential.authenticate.properties.headers).toEqual({
			Authorization: '=Bearer {{$credentials.apiKey.trim()}}',
			'PayPlug-Version': '2019-08-06',
		});
	});

	it('keeps the key secret', () => {
		expect(credential.properties.find((p) => p.name === 'apiKey')).toMatchObject({ typeOptions: { password: true } });
	});

	it('tests the key by listing one payment', () => {
		expect(credential.test.request).toEqual({
			baseURL: 'https://api.payplug.com',
			url: '/v1/payments',
			method: 'GET',
			qs: { per_page: 1 },
		});
	});
});
