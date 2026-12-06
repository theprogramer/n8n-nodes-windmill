import { describe, expect, it } from 'vitest';
import type { IPollFunctions } from 'n8n-workflow';
import { WindmillJobTrigger } from '../nodes/WindmillJobTrigger/WindmillJobTrigger.node';
import { createContext } from './helpers';

const poll = (ctx: unknown) => new WindmillJobTrigger().poll.call(ctx as IPollFunctions);

const jobs = [
	{ id: 'a', success: true, script_path: 'f/x/ok' },
	{ id: 'b', success: false, script_path: 'f/x/ko' },
];

function responder(req: Record<string, unknown>) {
	if (String(req.url).includes('get_result_maybe')) {
		return { completed: true, result: `result-${String(req.url).split('/').pop()}` };
	}
	return jobs.map((job) => ({ ...job }));
}

describe('Windmill Job Trigger', () => {
	it('polls jobs completed since the last check and stores the new checkpoint', async () => {
		const ctx = createContext(
			{ status: 'any', filters: { script_path_start: 'f/x/', tag: '' }, includeResult: true },
			responder,
			{ staticData: { lastTimeChecked: '2026-01-01T00:00:00.000Z' } },
		);
		const result = await poll(ctx);
		expect(result?.[0].map((i) => i.json)).toEqual([
			{ ...jobs[0], result: 'result-a' },
			{ ...jobs[1], result: 'result-b' },
		]);
		expect(ctx.requests[0].qs).toMatchObject({
			running: false,
			script_path_start: 'f/x/',
			completed_after: '2026-01-01T00:00:00.000Z',
			per_page: 100,
		});
		expect(ctx.requests[0].qs).not.toHaveProperty('tag');
		expect(ctx.staticData.lastTimeChecked).not.toBe('2026-01-01T00:00:00.000Z');
	});

	it('filters by status and can skip results', async () => {
		const ctx = createContext({ status: 'failed', filters: {}, includeResult: false }, responder);
		const result = await poll(ctx);
		expect(result?.[0].map((i) => i.json)).toEqual([jobs[1]]);
		expect(ctx.requests).toHaveLength(1);
	});

	it('returns null when nothing matched', async () => {
		const ctx = createContext({ status: 'succeeded', filters: {}, includeResult: false }, () => []);
		expect(await poll(ctx)).toBeNull();
	});

	it('fetches only the latest job in manual mode without moving the checkpoint', async () => {
		const ctx = createContext({ status: 'any', filters: {}, includeResult: false }, responder, {
			mode: 'manual',
		});
		await poll(ctx);
		expect(ctx.requests[0].qs).not.toHaveProperty('completed_after');
		expect(ctx.requests[0].qs).toMatchObject({ per_page: 1 });
		expect(ctx.staticData.lastTimeChecked).toBeUndefined();
	});
});
