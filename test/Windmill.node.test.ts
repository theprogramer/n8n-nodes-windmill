import { describe, expect, it } from 'vitest';
import type { IExecuteFunctions, ILoadOptionsFunctions } from 'n8n-workflow';
import { Windmill } from '../nodes/Windmill/Windmill.node';
import { getRunnableArguments, schemaToFields, searchScripts } from '../nodes/Windmill/methods';
import { normalizeBaseUrl } from '../nodes/Windmill/shared/transport';
import { createContext } from './helpers';

const JOB_ID = '0192b6f2-1111-7000-8000-000000000001';
const execute = (ctx: unknown) => new Windmill().execute.call(ctx as IExecuteFunctions);

describe('Windmill node description', () => {
	it('follows the resource/operation pattern and is usable as a tool', () => {
		const { description } = new Windmill();
		expect(description.name).toBe('windmill');
		expect(description.usableAsTool).toBe(true);
		expect(description.credentials).toEqual([{ name: 'windmillApi', required: true }]);
		expect(description.properties[0].name).toBe('resource');
	});
});

describe('transport', () => {
	it('normalizes base URLs', () => {
		expect(normalizeBaseUrl('https://w.example.com/')).toBe('https://w.example.com');
		expect(normalizeBaseUrl('https://w.example.com/api/')).toBe('https://w.example.com');
	});
});

describe('Job: run script', () => {
	it('queues the job, polls until completion and returns the result', async () => {
		let polls = 0;
		const ctx = createContext(
			{
				resource: 'job',
				operation: 'runScript',
				script: { mode: 'path', value: 'f/demo/hello world' },
				argumentsMode: 'fields',
				arguments: { mappingMode: 'defineBelow', value: { name: 'Ada', empty: '' } },
				waitForCompletion: true,
				options: { pollInterval: 0.001, tag: 'gpu' },
			},
			(req) => {
				if (req.method === 'POST') return JOB_ID;
				polls++;
				return polls < 2 ? { completed: false } : { completed: true, success: true, result: { hi: 'Ada' } };
			},
		);

		const [items] = await execute(ctx);

		expect(items).toEqual([
			{
				json: { jobId: JOB_ID, path: 'f/demo/hello world', kind: 'script', success: true, result: { hi: 'Ada' } },
				pairedItem: { item: 0 },
			},
		]);
		const [run, ...rest] = ctx.requests;
		expect(run.fullUrl).toBe('https://windmill.example.com/api/w/demo/jobs/run/p/f/demo/hello%20world');
		expect(run.qs).toEqual({ tag: 'gpu' });
		expect(JSON.parse(run.body as string)).toEqual({ name: 'Ada' });
		expect(rest.map((r) => r.fullUrl)).toEqual([
			`https://windmill.example.com/api/w/demo/jobs_u/completed/get_result_maybe/${JOB_ID}`,
			`https://windmill.example.com/api/w/demo/jobs_u/completed/get_result_maybe/${JOB_ID}`,
		]);
	});

	it('returns only the job id when not waiting (async webhook)', async () => {
		const ctx = createContext(
			{
				resource: 'job',
				operation: 'runFlow',
				flow: { mode: 'list', value: 'f/demo/flow' },
				argumentsMode: 'json',
				argumentsJson: '{"callback":"https://n8n/webhook-waiting/1"}',
				waitForCompletion: false,
				options: { scheduledInSecs: 30 },
			},
			() => `"${JOB_ID}"`,
		);
		const [items] = await execute(ctx);
		expect(items[0].json).toEqual({ jobId: JOB_ID, path: 'f/demo/flow', kind: 'flow' });
		expect(ctx.requests[0].fullUrl).toBe('https://windmill.example.com/api/w/demo/jobs/run/f/f/demo/flow');
		expect(ctx.requests[0].qs).toEqual({ scheduled_in_secs: 30 });
	});

	it('fails the item when the Windmill job fails', async () => {
		const ctx = createContext(
			{
				resource: 'job',
				operation: 'runScript',
				script: { mode: 'path', value: 'f/demo/boom' },
				argumentsMode: 'json',
				argumentsJson: '{}',
				waitForCompletion: true,
				options: { pollInterval: 0.001 },
			},
			(req) =>
				req.method === 'POST'
					? JOB_ID
					: { completed: true, success: false, result: { error: { message: 'kaboom' } } },
		);
		await expect(execute(ctx)).rejects.toThrow(/failed: kaboom/);
	});

	it('times out while the job keeps running', async () => {
		const ctx = createContext(
			{
				resource: 'job',
				operation: 'runScript',
				script: { mode: 'path', value: 'f/demo/slow' },
				argumentsMode: 'json',
				argumentsJson: '{}',
				waitForCompletion: true,
				options: { pollInterval: 0.001, timeout: 0.01 },
			},
			(req) => (req.method === 'POST' ? JOB_ID : { completed: false }),
		);
		await expect(execute(ctx)).rejects.toThrow(/did not complete/);
	});

	it('rejects invalid JSON arguments and honours continueOnFail', async () => {
		const ctx = createContext(
			{
				resource: 'job',
				operation: 'runScript',
				script: { mode: 'path', value: 'f/demo/x' },
				argumentsMode: 'json',
				argumentsJson: '[1,2]',
			},
			() => JOB_ID,
			{ continueOnFail: true },
		);
		const [items] = await execute(ctx);
		expect(items[0].json.error).toMatch(/must be a JSON object/);
		expect(ctx.requests).toHaveLength(0);
	});

	it('rejects path traversal', async () => {
		const ctx = createContext(
			{
				resource: 'job',
				operation: 'runScript',
				script: { mode: 'path', value: 'f/../../admin' },
				argumentsMode: 'json',
				argumentsJson: '{}',
			},
			() => JOB_ID,
		);
		await expect(execute(ctx)).rejects.toThrow(/Invalid Windmill path/);
	});
});

describe('Job: other operations', () => {
	it('gets, cancels and fetches results', async () => {
		const ctx = createContext(
			[
				{ resource: 'job', operation: 'get', jobId: JOB_ID },
				{ resource: 'job', operation: 'cancel', jobId: JOB_ID, reason: 'stop' },
				{ resource: 'job', operation: 'getResult', jobId: JOB_ID },
			],
			(req) => {
				if (String(req.url).includes('cancel')) return 'canceled';
				if (String(req.url).includes('get_result_maybe')) return { completed: true, success: true, result: 1 };
				return { id: JOB_ID, type: 'CompletedJob' };
			},
		);
		const [items] = await execute(ctx);
		expect(items.map((i) => i.json)).toEqual([
			{ id: JOB_ID, type: 'CompletedJob' },
			{ jobId: JOB_ID, canceled: true, message: 'canceled' },
			{ jobId: JOB_ID, completed: true, success: true, result: 1 },
		]);
		expect(ctx.requests[0].qs).toEqual({ no_logs: true });
		expect(JSON.parse(ctx.requests[1].body as string)).toEqual({ reason: 'stop' });
		expect(items.map((i) => i.pairedItem)).toEqual([{ item: 0 }, { item: 1 }, { item: 2 }]);
	});

	it('paginates Get Many with return all', async () => {
		const ctx = createContext(
			{ resource: 'job', operation: 'getAll', returnAll: true, filters: { success: false, job_kinds: '' } },
			(req) => {
				const page = (req.qs as { page: number }).page;
				return page === 1 ? Array.from({ length: 100 }, (_, n) => ({ id: n })) : [{ id: 100 }];
			},
		);
		const [items] = await execute(ctx);
		expect(items).toHaveLength(101);
		expect(ctx.requests[0].qs).toEqual({ success: false, page: 1, per_page: 100 });
	});

	it('respects the limit', async () => {
		const ctx = createContext(
			{ resource: 'script', operation: 'getAll', returnAll: false, limit: 3 },
			() => Array.from({ length: 3 }, (_, n) => ({ path: `f/a/${n}` })),
		);
		const [items] = await execute(ctx);
		expect(items).toHaveLength(3);
		expect(ctx.requests[0].qs).toEqual({ page: 1, per_page: 3 });
		expect(ctx.requests[0].fullUrl).toBe('https://windmill.example.com/api/w/demo/scripts/list');
	});
});

describe('Catalog resources', () => {
	it.each([
		['variable', 'variables/get_value/u/ada/key', 'v'],
		['resource', 'resources/get_value/f/db/pg', { host: 'x' }],
	])('gets a %s value', async (resource, url, value) => {
		const path = url.split('/').slice(2).join('/');
		const ctx = createContext({ resource, operation: 'get', path }, () => value);
		const [items] = await execute(ctx);
		expect(items[0].json).toEqual({ path, value });
		expect(ctx.requests[0].fullUrl).toBe(`https://windmill.example.com/api/w/demo/${url}`);
	});

	it('gets a flow by path', async () => {
		const ctx = createContext(
			{ resource: 'flow', operation: 'get', flow: { mode: 'path', value: 'f/x/y' } },
			() => ({ path: 'f/x/y' }),
		);
		await execute(ctx);
		expect(ctx.requests[0].fullUrl).toBe('https://windmill.example.com/api/w/demo/flows/get/f/x/y');
	});
});

describe('methods', () => {
	it('maps a Windmill JSON schema to resource mapper fields', () => {
		const fields = schemaToFields({
			order: ['b', 'a'],
			required: ['a'],
			properties: {
				a: { type: 'integer', description: 'count' },
				b: { type: 'string', enum: ['x', 'y'] },
				c: { type: 'string', format: 'date-time' },
				d: { type: 'object' },
				e: { type: 'array' },
				f: { type: 'boolean' },
			},
		});
		expect(fields.map((f) => [f.id, f.type, f.required])).toEqual([
			['b', 'options', false],
			['a', 'number', true],
			['c', 'dateTime', false],
			['d', 'object', false],
			['e', 'array', false],
			['f', 'boolean', false],
		]);
		expect(fields[0].options).toEqual([
			{ name: 'x', value: 'x' },
			{ name: 'y', value: 'y' },
		]);
		expect(schemaToFields(undefined)).toEqual([]);
	});

	it('loads arguments of the selected flow', async () => {
		const ctx = createContext(
			{ operation: 'runFlow', flow: { mode: 'list', value: 'f/x/flow' } },
			() => ({ schema: { properties: { name: { type: 'string' } }, required: ['name'] } }),
		);
		const result = await getRunnableArguments.call(ctx as unknown as ILoadOptionsFunctions);
		expect(result.fields.map((f) => f.id)).toEqual(['name']);
		expect(ctx.requests[0].fullUrl).toBe('https://windmill.example.com/api/w/demo/flows/get/f/x/flow');
	});

	it('asks to select a script before loading arguments', async () => {
		const ctx = createContext({ operation: 'runScript', script: { mode: 'list', value: '' } }, () => ({}));
		const result = await getRunnableArguments.call(ctx as unknown as ILoadOptionsFunctions);
		expect(result.fields).toEqual([]);
		expect(ctx.requests).toHaveLength(0);
	});

	it('searches scripts with filtering and pagination token', async () => {
		const ctx = createContext({}, () => [
			{ path: 'f/a/hello', summary: 'Say hello' },
			{ path: 'f/a/other' },
		]);
		const result = await searchScripts.call(ctx as unknown as ILoadOptionsFunctions, 'HELLO');
		expect(result.results).toEqual([
			{
				name: 'Say hello (f/a/hello)',
				value: 'f/a/hello',
				url: 'https://windmill.example.com/scripts/get/f/a/hello?workspace=demo',
			},
		]);
		expect(result.paginationToken).toBeUndefined();
	});
});
