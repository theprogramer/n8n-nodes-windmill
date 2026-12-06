import type {
	IDataObject,
	IExecuteFunctions,
	IHookFunctions,
	IHttpRequestMethods,
	IHttpRequestOptions,
	ILoadOptionsFunctions,
	IPollFunctions,
	JsonObject,
	RequestPath,
	WithRequestTarget,
} from 'n8n-workflow';
import { NodeApiError, NodeOperationError, requestPath } from 'n8n-workflow';

export const CREDENTIAL_NAME = 'windmillApi';

export type WindmillContext = IExecuteFunctions | IHookFunctions | ILoadOptionsFunctions | IPollFunctions;

export interface WindmillCredentials {
	baseUrl: string;
	workspace: string;
	token: string;
}

export interface WindmillRequestOptions {
	qs?: IDataObject;
	body?: unknown;
	/** Return the body as text instead of parsing JSON (some Windmill endpoints answer text/plain). */
	text?: boolean;
	/** Item index used to attach errors to the right item. */
	itemIndex?: number;
}

export function normalizeBaseUrl(baseUrl: string): string {
	return baseUrl.trim().replace(/\/+$/, '').replace(/\/api$/, '');
}

/**
 * Windmill paths (`u/alice/my_script`, `f/folder/flow`) contain slashes that are part of
 * the route. Encode each segment on its own so that no other character can alter the URL.
 */
export function windmillPath(context: WindmillContext, path: string, itemIndex = 0): RequestPath {
	const trimmed = String(path ?? '').trim().replace(/^\/+|\/+$/g, '');
	const segments = trimmed.split('/');
	if (trimmed === '' || segments.some((segment) => segment === '' || segment === '.' || segment === '..')) {
		throw new NodeOperationError(context.getNode(), `Invalid Windmill path: "${path}"`, {
			itemIndex,
			description: 'A Windmill path looks like u/username/name or f/folder/name',
		});
	}
	return segments
		.slice(1)
		.reduce<RequestPath>((acc, segment) => requestPath`${acc}/${segment}`, requestPath`${segments[0]}`);
}

export async function getWindmillCredentials(this: WindmillContext): Promise<WindmillCredentials> {
	const credentials = await this.getCredentials<WindmillCredentials>(CREDENTIAL_NAME);
	return {
		...credentials,
		baseUrl: normalizeBaseUrl(credentials.baseUrl),
		workspace: String(credentials.workspace).trim(),
	};
}

/**
 * Calls the Windmill API inside the workspace configured in the credentials.
 * `resource` is the path that follows `/api/w/{workspace}`.
 */
export async function windmillApiRequest<T = unknown>(
	this: WindmillContext,
	method: IHttpRequestMethods,
	resource: RequestPath,
	options: WindmillRequestOptions = {},
): Promise<T> {
	const { baseUrl, workspace } = await getWindmillCredentials.call(this);

	const requestOptions: WithRequestTarget<IHttpRequestOptions> = {
		method,
		baseURL: `${baseUrl}/api`,
		url: requestPath`/w/${workspace}/${resource}`,
		qs: options.qs,
		json: !options.text,
	};
	if (options.body !== undefined) {
		requestOptions.body = options.body as IDataObject;
		requestOptions.headers = { 'Content-Type': 'application/json' };
		if (options.text) requestOptions.body = JSON.stringify(options.body);
	}
	if (options.text) requestOptions.returnFullResponse = false;

	try {
		return (await this.helpers.httpRequestWithAuthentication.call(
			this,
			CREDENTIAL_NAME,
			requestOptions,
		)) as T;
	} catch (error) {
		throw new NodeApiError(this.getNode(), error as JsonObject, { itemIndex: options.itemIndex });
	}
}

/** Fetches every page of a Windmill list endpoint (page/per_page pagination) up to `limit`. */
export async function windmillApiRequestAllItems<T = IDataObject>(
	this: WindmillContext,
	resource: RequestPath,
	qs: IDataObject = {},
	limit?: number,
	itemIndex?: number,
): Promise<T[]> {
	const perPage = 100;
	const results: T[] = [];
	let page = 1;

	while (true) {
		const pageSize = limit === undefined ? perPage : Math.min(perPage, limit - results.length);
		const data = (await windmillApiRequest.call(this, 'GET', resource, {
			qs: { ...qs, page, per_page: pageSize },
			itemIndex,
		})) as T[];
		const pageItems = Array.isArray(data) ? data : [];
		results.push(...pageItems);
		if (pageItems.length < pageSize || (limit !== undefined && results.length >= limit)) break;
		page++;
	}

	return limit === undefined ? results : results.slice(0, limit);
}
