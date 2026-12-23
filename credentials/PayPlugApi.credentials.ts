import type {
	IAuthenticateGeneric,
	ICredentialTestRequest,
	ICredentialType,
	Icon,
	INodeProperties,
} from 'n8n-workflow';
import { API_VERSION, BASE_URL } from '../nodes/PayPlug/GenericFunctions';

export class PayPlugApi implements ICredentialType {
	name = 'payPlugApi';

	displayName = 'PayPlug API';

	icon: Icon = { light: 'file:../nodes/PayPlug/payplug.svg', dark: 'file:../nodes/PayPlug/payplug.dark.svg' };

	documentationUrl = 'https://github.com/NassimBenNsib/n8n-nodes-payplug?tab=readme-ov-file#credentials';

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			required: true,
			default: '',
			description:
				'An API key from the PayPlug portal (API keys section), Test or Live. A legacy secret key (sk_test_… or sk_live_…) also works while PayPlug still accepts it. The key decides test or live mode.',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				Authorization: '=Bearer {{$credentials.apiKey.trim()}}',
				'PayPlug-Version': API_VERSION,
			},
		},
	};

	// Lists at most one payment. PayPlug answers a wrong key with HTTP 401
	// "The API key you provided (…) is not valid.", which fails the test.
	test: ICredentialTestRequest = {
		request: {
			baseURL: BASE_URL,
			url: '/v1/payments',
			method: 'GET',
			qs: { per_page: 1 },
		},
	};
}
