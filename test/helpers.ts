import { vi } from 'vitest';
import type { IDataObject, INode } from 'n8n-workflow';

export const credentials = {
	baseUrl: 'https://windmill.example.com/',
	workspace: 'demo',
	token: 'secret-token',
};

export const node: INode = {
	id: 'node-id',
	name: 'Windmill',
	type: 'n8n-nodes-windmill.windmill',
	typeVersion: 1,
	position: [0, 0],
	parameters: {},
};

export type Responder = (options: IDataObject) => unknown;

function getPath(source: IDataObject, path: string): unknown {
	return path.split('.').reduce<unknown>((acc, key) => (acc as IDataObject | undefined)?.[key], source);
}

/** Builds a fake n8n function context good enough for the node code paths under test. */
export function createContext(
	parameters: IDataObject | IDataObject[],
	responder: Responder,
	extra: IDataObject = {},
) {
	const perItem = Array.isArray(parameters) ? parameters : [parameters];
	const staticData: IDataObject = (extra.staticData as IDataObject) ?? {};
	const requests: IDataObject[] = [];
	const httpRequestWithAuthentication = vi.fn(async function (_cred: string, options: IDataObject) {
		const normalized = {
			...options,
			url: String(options.url),
			fullUrl: `${options.baseURL ?? ''}${String(options.url)}`,
		};
		requests.push(normalized);
		return await responder(normalized);
	});

	const context = {
		requests,
		staticData,
		getNode: () => node,
		getInputData: () => perItem.map(() => ({ json: {} })),
		getNodeParameter: (name: string, itemIndexOrFallback?: unknown, fallback?: unknown, options?: IDataObject) => {
			const index = typeof itemIndexOrFallback === 'number' ? itemIndexOrFallback : 0;
			const def = typeof itemIndexOrFallback === 'number' ? fallback : itemIndexOrFallback;
			const value = getPath(perItem[index] ?? perItem[0], name);
			if (value === undefined) return def;
			if (options?.extractValue && value && typeof value === 'object' && 'value' in (value as IDataObject)) {
				return (value as IDataObject).value;
			}
			return value;
		},
		getCurrentNodeParameter: (name: string, options?: IDataObject) =>
			context.getNodeParameter(name, 0, undefined, options),
		getCredentials: async () => credentials,
		continueOnFail: () => Boolean(extra.continueOnFail),
		getMode: () => (extra.mode as string) ?? 'trigger',
		getWorkflowStaticData: () => staticData,
		getExecutionCancelSignal: () => undefined,
		getNodeWebhookUrl: () => 'https://n8n.example.com/webhook/abc/webhook',
		getBodyData: () => (extra.body as IDataObject) ?? {},
		getHeaderData: () => (extra.headers as IDataObject) ?? {},
		getQueryData: () => (extra.query as IDataObject) ?? {},
		getResponseObject: () => extra.res,
		logger: { warn: vi.fn(), debug: vi.fn(), info: vi.fn(), error: vi.fn() },
		helpers: {
			httpRequestWithAuthentication,
			returnJsonArray: (data: IDataObject | IDataObject[]) =>
				(Array.isArray(data) ? data : [data]).map((json) => ({ json })),
		},
	};
	return context;
}
