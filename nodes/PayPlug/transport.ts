import {
	NodeApiError,
	type IDataObject,
	type IExecuteFunctions,
	type IHttpRequestMethods,
	type IWebhookFunctions,
	type JsonObject,
} from 'n8n-workflow';
import { BASE_URL, CREDENTIAL_NAME, errorBody, errorMessage, errorStatus } from './GenericFunctions';

/**
 * Calls PayPlug with the credential's key. A refused request throws a
 * NodeApiError carrying PayPlug's own message, the parameter details of a 400,
 * and the HTTP status as httpCode.
 */
export async function payPlugRequest(
	this: IExecuteFunctions | IWebhookFunctions,
	method: IHttpRequestMethods,
	path: string,
	body?: IDataObject,
): Promise<unknown> {
	try {
		return await this.helpers.httpRequestWithAuthentication.call(this, CREDENTIAL_NAME, {
			method,
			url: `${BASE_URL}${path}`,
			body,
			json: true,
		});
	} catch (error) {
		const response = errorBody(error);
		const parsed = errorMessage(response);
		if (parsed === undefined) throw new NodeApiError(this.getNode(), error as JsonObject);
		const status = errorStatus(error);
		// Built from PayPlug's body: re-wrapping the caught NodeApiError would hand
		// back the original and drop this message.
		const apiError = new NodeApiError(this.getNode(), response as JsonObject, {
			message: parsed.message,
			description: parsed.description,
			httpCode: status === undefined ? undefined : String(status),
		});
		// Without a description NodeApiError repeats PayPlug's message there.
		apiError.description = parsed.description ?? null;
		throw apiError;
	}
}
