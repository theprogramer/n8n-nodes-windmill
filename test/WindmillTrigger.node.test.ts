import { describe, expect, it, vi } from 'vitest';
import type { IHookFunctions, IWebhookFunctions } from 'n8n-workflow';
import { safeEqual, WindmillTrigger, withToken } from '../nodes/WindmillTrigger/WindmillTrigger.node';
import { createContext } from './helpers';

const hooks = new WindmillTrigger().webhookMethods.default;
const HOOK_URL = 'https://n8n.example.com/webhook/abc/webhook';

function fakeResponse() {
	const res = { status: vi.fn(), json: vi.fn() };
	res.status.mockReturnValue(res);
	return res;
}

describe('Windmill Trigger description', () => {
	it('is a webhook trigger with full lifecycle', () => {
		const { description } = new WindmillTrigger();
		expect(description.inputs).toEqual([]);
		expect(description.webhooks?.[0]).toMatchObject({ httpMethod: 'POST', name: 'default' });
		expect(Object.keys(hooks)).toEqual(['checkExists', 'create', 'delete']);
	});

	it('helpers', () => {
		expect(withToken('https://a/b', 't')).toBe('https://a/b?n8n_token=t');
		expect(withToken('https://a/b?x=1', 't')).toBe('https://a/b?x=1&n8n_token=t');
		expect(safeEqual('abc', 'abc')).toBe(true);
		expect(safeEqual('abc', 'abd')).toBe(false);
		expect(safeEqual('abc', 'ab')).toBe(false);
	});
});

describe('workspace events lifecycle', () => {
	it('registers a token protected webhook, then restores the previous one', async () => {
		let settings: Record<string, unknown> = {
			webhook: 'https://other.example.com/hook',
			webhook_events: ['CreateScript'],
		};
		const responder = (req: Record<string, unknown>) => {
			if (String(req.url).endsWith('get_settings')) return settings;
			const body = JSON.parse(req.body as string);
			settings = { webhook: body.webhook, webhook_events: body.events };
			return 'ok';
		};
		const ctx = createContext({ source: 'workspace', events: ['CreateScript', 'UpdateFlow'] }, responder);
		const hook = ctx as unknown as IHookFunctions;

		expect(await hooks.checkExists.call(hook)).toBe(false);
		expect(await hooks.create.call(hook)).toBe(true);

		const token = ctx.staticData.token as string;
		expect(token).toMatch(/^[0-9a-f]{48}$/);
		expect(settings).toEqual({
			webhook: `${HOOK_URL}?n8n_token=${token}`,
			webhook_events: ['CreateScript', 'UpdateFlow'],
		});
		expect(ctx.requests[1].fullUrl).toBe('https://windmill.example.com/api/w/demo/workspaces/edit_webhook');
		expect(await hooks.checkExists.call(hook)).toBe(true);

		expect(await hooks.delete.call(hook)).toBe(true);
		expect(settings).toEqual({ webhook: 'https://other.example.com/hook', webhook_events: ['CreateScript'] });
		expect(ctx.staticData).toEqual({});
	});

	it('sends null events for "all events" and leaves a foreign webhook untouched on delete', async () => {
		let settings: Record<string, unknown> = { webhook: null };
		const ctx = createContext({ source: 'workspace', events: ['*'] }, (req) => {
			if (String(req.url).endsWith('get_settings')) return settings;
			const body = JSON.parse(req.body as string);
			expect(body.events).toBeNull();
			settings = { webhook: body.webhook };
			return 'ok';
		});
		const hook = ctx as unknown as IHookFunctions;
		await hooks.create.call(hook);
		settings = { webhook: 'https://someone-else/changed-it' };
		const before = ctx.requests.length;
		expect(await hooks.delete.call(hook)).toBe(true);
		expect(ctx.requests.length - before).toBe(1); // only get_settings
	});

	it('does nothing for custom webhooks', async () => {
		const ctx = createContext({ source: 'custom' }, () => {
			throw new Error('should not call the API');
		});
		const hook = ctx as unknown as IHookFunctions;
		expect(await hooks.checkExists.call(hook)).toBe(true);
		expect(await hooks.create.call(hook)).toBe(true);
		expect(await hooks.delete.call(hook)).toBe(true);
	});
});

describe('receiving webhooks', () => {
	const event = { type: 'CreateScript', workspace: 'demo', path: 'f/a/b', hash: '123' };
	const receive = (params: Record<string, unknown>, extra: Record<string, unknown>) => {
		const res = fakeResponse();
		const ctx = createContext(params, () => undefined, { ...extra, res });
		return { res, run: () => new WindmillTrigger().webhook.call(ctx as unknown as IWebhookFunctions) };
	};

	it('emits workspace events that carry the right token', async () => {
		const { run } = receive(
			{ source: 'workspace', events: ['CreateScript'] },
			{ staticData: { token: 'tok' }, query: { n8n_token: 'tok' }, body: event },
		);
		expect(await run()).toEqual({ workflowData: [[{ json: event }]] });
	});

	it('rejects a wrong token with 401', async () => {
		const { run, res } = receive(
			{ source: 'workspace', events: ['*'] },
			{ staticData: { token: 'tok' }, query: { n8n_token: 'nope' }, body: event },
		);
		expect(await run()).toEqual({ noWebhookResponse: true });
		expect(res.status).toHaveBeenCalledWith(401);
	});

	it('ignores events that were not selected', async () => {
		const { run } = receive(
			{ source: 'workspace', events: ['DeleteFlow'] },
			{ staticData: { token: 'tok' }, query: { n8n_token: 'tok' }, body: event },
		);
		expect(await run()).toEqual({ webhookResponse: { ignored: true } });
	});

	it.each([
		[{ 'x-windmill-secret': 's3cret' }, true],
		[{ authorization: 'Bearer s3cret' }, true],
		[{ 'x-windmill-secret': 'wrong' }, false],
		[{}, false],
	])('custom webhook with secret, headers %j → accepted=%s', async (headers, accepted) => {
		const body = { job: 'done', result: 42 };
		const { run, res } = receive({ source: 'custom', secret: 's3cret' }, { headers, body });
		const response = await run();
		if (accepted) expect(response).toEqual({ workflowData: [[{ json: body }]] });
		else expect(res.status).toHaveBeenCalledWith(401);
	});

	it('custom webhook without secret accepts any call', async () => {
		const { run } = receive({ source: 'custom', secret: '' }, { body: { ok: true } });
		expect(await run()).toEqual({ workflowData: [[{ json: { ok: true } }]] });
	});
});
