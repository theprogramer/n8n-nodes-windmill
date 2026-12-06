import type { IDataObject, IExecuteFunctions, RequestPath } from 'n8n-workflow';
import {
	jsonParse,
	NodeOperationError,
	requestPath,
	sleepUnlessExecutionCancelled,
} from 'n8n-workflow';
import {
	windmillApiRequest,
	windmillApiRequestAllItems,
	windmillPath,
} from './shared/transport';

export interface CompletedResultMaybe {
	completed: boolean;
	success?: boolean;
	result?: unknown;
	started?: boolean;
}

export interface RunOptions {
	cacheTtl?: number;
	pollInterval?: number;
	scheduledInSecs?: number;
	timeout?: number;
	tag?: string;
}

function readArguments(this: IExecuteFunctions, i: number): IDataObject {
	const mode = this.getNodeParameter('argumentsMode', i) as string;
	if (mode === 'json') {
		const raw = this.getNodeParameter('argumentsJson', i, '{}') as string | IDataObject;
		const args = typeof raw === 'string' ? jsonParse<unknown>(raw || '{}', {
			errorMessage: 'Arguments (JSON) is not valid JSON',
		}) : raw;
		if (args === null || typeof args !== 'object' || Array.isArray(args)) {
			throw new NodeOperationError(this.getNode(), 'Arguments (JSON) must be a JSON object', {
				itemIndex: i,
			});
		}
		return args as IDataObject;
	}

	const mapped = this.getNodeParameter('arguments.value', i, {}) as IDataObject | null;
	const args: IDataObject = {};
	for (const [key, value] of Object.entries(mapped ?? {})) {
		if (value !== undefined && value !== null && value !== '') args[key] = value;
	}
	return args;
}

/** Polls Windmill until the job completes or the timeout is reached. */
export async function waitForJob(
	this: IExecuteFunctions,
	jobId: string,
	timeoutSeconds: number,
	pollIntervalSeconds: number,
	i: number,
): Promise<CompletedResultMaybe> {
	const deadline = Date.now() + timeoutSeconds * 1000;
	while (true) {
		const status = (await windmillApiRequest.call(
			this,
			'GET',
			requestPath`jobs_u/completed/get_result_maybe/${jobId}`,
			{ itemIndex: i },
		)) as CompletedResultMaybe;
		if (status.completed) return status;
		if (Date.now() >= deadline) {
			throw new NodeOperationError(
				this.getNode(),
				`Windmill job ${jobId} did not complete within ${timeoutSeconds} seconds`,
				{
					itemIndex: i,
					description:
						'The job is still running in Windmill. Increase the timeout, or turn off "Wait for Completion" and fetch the result later with the "Get Result" operation.',
				},
			);
		}
		await sleepUnlessExecutionCancelled(this, pollIntervalSeconds * 1000);
	}
}

export async function runJob(this: IExecuteFunctions, i: number): Promise<IDataObject> {
	const operation = this.getNodeParameter('operation', i) as string;
	const kind = operation === 'runFlow' ? 'flow' : 'script';
	const path = this.getNodeParameter(kind, i, '', { extractValue: true }) as string;
	const args = readArguments.call(this, i);
	const wait = this.getNodeParameter('waitForCompletion', i, true) as boolean;
	const options = this.getNodeParameter('options', i, {}) as RunOptions;

	const qs: IDataObject = {};
	if (options.tag) qs.tag = options.tag;
	if (options.cacheTtl) qs.cache_ttl = options.cacheTtl;
	if (options.scheduledInSecs) qs.scheduled_in_secs = options.scheduledInSecs;

	const target = windmillPath(this, path, i);
	const resource: RequestPath =
		kind === 'flow' ? requestPath`jobs/run/f/${target}` : requestPath`jobs/run/p/${target}`;

	const response = await windmillApiRequest.call(this, 'POST', resource, {
		qs,
		body: args,
		text: true,
		itemIndex: i,
	});
	const jobId = String(response).trim().replace(/^"|"$/g, '');

	if (!wait) return { jobId, path, kind };

	const outcome = await waitForJob.call(
		this,
		jobId,
		options.timeout ?? 600,
		options.pollInterval ?? 2,
		i,
	);

	if (outcome.success === false) {
		const error = (outcome.result as IDataObject | undefined)?.error as IDataObject | undefined;
		throw new NodeOperationError(
			this.getNode(),
			`Windmill job ${jobId} failed: ${String(error?.message ?? 'unknown error')}`,
			{
				itemIndex: i,
				description: error?.stack ? String(error.stack) : JSON.stringify(outcome.result),
			},
		);
	}

	return { jobId, path, kind, success: true, result: outcome.result as IDataObject };
}

export async function executeOperation(
	this: IExecuteFunctions,
	resource: string,
	operation: string,
	i: number,
): Promise<IDataObject | IDataObject[]> {
	if (resource === 'job') {
		if (operation === 'runScript' || operation === 'runFlow') return await runJob.call(this, i);

		if (operation === 'getAll') {
			const filters = this.getNodeParameter('filters', i, {}) as IDataObject;
			return await getMany.call(this, requestPath`jobs/list`, filters, i);
		}

		const jobId = (this.getNodeParameter('jobId', i) as string).trim();
		if (operation === 'get') {
			const includeLogs = this.getNodeParameter('includeLogs', i, false) as boolean;
			return (await windmillApiRequest.call(this, 'GET', requestPath`jobs_u/get/${jobId}`, {
				qs: { no_logs: !includeLogs },
				itemIndex: i,
			})) as IDataObject;
		}
		if (operation === 'getResult') {
			const status = (await windmillApiRequest.call(
				this,
				'GET',
				requestPath`jobs_u/completed/get_result_maybe/${jobId}`,
				{ itemIndex: i },
			)) as IDataObject;
			return { jobId, ...status };
		}
		if (operation === 'cancel') {
			const reason = this.getNodeParameter('reason', i, '') as string;
			const response = await windmillApiRequest.call(
				this,
				'POST',
				requestPath`jobs_u/queue/cancel/${jobId}`,
				{ body: reason ? { reason } : {}, text: true, itemIndex: i },
			);
			return { jobId, canceled: true, message: String(response ?? '') };
		}
	}

	if (['script', 'flow', 'variable', 'resource'].includes(resource)) {
		if (operation === 'getAll') {
			const filters = this.getNodeParameter('filters', i, {}) as IDataObject;
			const listPath = {
				script: requestPath`scripts/list`,
				flow: requestPath`flows/list`,
				variable: requestPath`variables/list`,
				resource: requestPath`resources/list`,
			}[resource as 'script' | 'flow' | 'variable' | 'resource'];
			return await getMany.call(this, listPath, filters, i);
		}

		if (operation === 'get') {
			if (resource === 'script' || resource === 'flow') {
				const path = this.getNodeParameter(resource, i, '', { extractValue: true }) as string;
				const target = windmillPath(this, path, i);
				const url =
					resource === 'flow' ? requestPath`flows/get/${target}` : requestPath`scripts/get/p/${target}`;
				return (await windmillApiRequest.call(this, 'GET', url, { itemIndex: i })) as IDataObject;
			}
			const path = this.getNodeParameter('path', i) as string;
			const target = windmillPath(this, path, i);
			const url =
				resource === 'variable'
					? requestPath`variables/get_value/${target}`
					: requestPath`resources/get_value/${target}`;
			const value = await windmillApiRequest.call(this, 'GET', url, { itemIndex: i });
			return { path, value: value as IDataObject };
		}
	}

	throw new NodeOperationError(
		this.getNode(),
		`The operation "${operation}" is not supported for resource "${resource}"`,
		{ itemIndex: i },
	);
}

async function getMany(
	this: IExecuteFunctions,
	resource: RequestPath,
	filters: IDataObject,
	i: number,
): Promise<IDataObject[]> {
	const returnAll = this.getNodeParameter('returnAll', i, false) as boolean;
	const limit = returnAll ? undefined : (this.getNodeParameter('limit', i, 50) as number);
	const qs: IDataObject = {};
	for (const [key, value] of Object.entries(filters)) {
		if (value !== '' && value !== undefined && value !== null) qs[key] = value;
	}
	return (await windmillApiRequestAllItems.call(this, resource, qs, limit, i)) as IDataObject[];
}
