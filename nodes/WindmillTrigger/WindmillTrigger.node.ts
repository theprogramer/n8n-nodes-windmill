import { randomBytes, timingSafeEqual } from 'crypto';
import type {
	IDataObject,
	IHookFunctions,
	INodeType,
	INodeTypeDescription,
	IWebhookFunctions,
	IWebhookResponseData,
} from 'n8n-workflow';
import { NodeConnectionTypes, NodeOperationError, requestPath } from 'n8n-workflow';
import { windmillApiRequest } from '../Windmill/shared/transport';

export const WORKSPACE_EVENTS = [
	'CreateApp',
	'UpdateApp',
	'DeleteApp',
	'CreateFlow',
	'UpdateFlow',
	'ArchiveFlow',
	'DeleteFlow',
	'CreateFolder',
	'UpdateFolder',
	'DeleteFolder',
	'CreateResource',
	'UpdateResource',
	'DeleteResource',
	'CreateResourceType',
	'UpdateResourceType',
	'DeleteResourceType',
	'CreateScript',
	'UpdateScript',
	'DeleteScript',
	'DeleteScriptPath',
	'CreateVariable',
	'UpdateVariable',
	'DeleteVariable',
	'TokenExpiringSoon',
	'TokenExpired',
] as const;

const TOKEN_PARAM = 'n8n_token';
const SECRET_HEADER = 'x-windmill-secret';

interface WorkspaceSettings {
	webhook?: string | null;
	webhook_events?: string[] | null;
}

interface TriggerStaticData extends IDataObject {
	token?: string;
	registeredUrl?: string;
	previousWebhook?: string | null;
	previousEvents?: string[] | null;
}

function humanize(event: string): string {
	return event.replace(/([a-z])([A-Z])/g, '$1 $2');
}

export function safeEqual(a: string, b: string): boolean {
	const left = Buffer.from(a);
	const right = Buffer.from(b);
	return left.length === right.length && timingSafeEqual(left, right);
}

export function withToken(url: string, token: string): string {
	const separator = url.includes('?') ? '&' : '?';
	return `${url}${separator}${TOKEN_PARAM}=${token}`;
}

export class WindmillTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Windmill Trigger',
		name: 'windmillTrigger',
		icon: { light: 'file:../../icons/windmill.svg', dark: 'file:../../icons/windmill.dark.svg' },
		group: ['trigger'],
		version: 1,
		subtitle: '={{$parameter["source"] === "workspace" ? "Workspace events" : "Custom webhook"}}',
		description: 'Starts the workflow when Windmill sends a webhook',
		defaults: {
			name: 'Windmill Trigger',
		},
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [
			{
				name: 'windmillApi',
				required: true,
				displayOptions: { show: { source: ['workspace'] } },
			},
		],
		webhooks: [
			{
				name: 'default',
				httpMethod: 'POST',
				responseMode: 'onReceived',
				path: 'webhook',
			},
		],
		properties: [
			{
				displayName: 'Source',
				name: 'source',
				type: 'options',
				noDataExpression: true,
				options: [
					{
						name: 'Workspace Events',
						value: 'workspace',
						description:
							'Registers this webhook in the Windmill workspace settings (needs an admin token)',
					},
					{
						name: 'Custom Webhook',
						value: 'custom',
						description:
							'Receives calls made by your own Windmill scripts, flows, error or success handlers',
					},
				],
				default: 'workspace',
			},
			{
				displayName:
					'A Windmill workspace has a single webhook. Activating this workflow replaces it and deactivating restores the previous one.',
				name: 'workspaceNotice',
				type: 'notice',
				default: '',
				displayOptions: { show: { source: ['workspace'] } },
			},
			{
				displayName: 'Events',
				name: 'events',
				type: 'multiOptions',
				required: true,
				default: [],
				displayOptions: { show: { source: ['workspace'] } },
				options: [
					{ name: '* (All Events)', value: '*' },
					...WORKSPACE_EVENTS.map((event) => ({ name: humanize(event), value: event })),
				],
				description: 'Workspace events that start the workflow',
			},
			{
				displayName:
					'POST JSON to the webhook URL above from a Windmill script, flow step, or error/success handler. See the package README for ready-to-use snippets.',
				name: 'customNotice',
				type: 'notice',
				default: '',
				displayOptions: { show: { source: ['custom'] } },
			},
			{
				displayName: 'Secret',
				name: 'secret',
				type: 'string',
				typeOptions: { password: true },
				default: '',
				displayOptions: { show: { source: ['custom'] } },
				description:
					'If set, requests must send it in the X-Windmill-Secret header (or as Bearer token). Store it as a secret variable in Windmill.',
			},
		],
	};

	webhookMethods = {
		default: {
			async checkExists(this: IHookFunctions): Promise<boolean> {
				if (this.getNodeParameter('source') !== 'workspace') return true;
				const staticData = this.getWorkflowStaticData('node') as TriggerStaticData;
				if (!staticData.registeredUrl) return false;
				const settings = (await windmillApiRequest.call(
					this,
					'GET',
					requestPath`workspaces/get_settings`,
				)) as WorkspaceSettings;
				return settings.webhook === staticData.registeredUrl;
			},

			async create(this: IHookFunctions): Promise<boolean> {
				if (this.getNodeParameter('source') !== 'workspace') return true;
				const webhookUrl = this.getNodeWebhookUrl('default');
				if (!webhookUrl) {
					throw new NodeOperationError(this.getNode(), 'Could not determine the webhook URL');
				}
				const events = this.getNodeParameter('events', []) as string[];
				const staticData = this.getWorkflowStaticData('node') as TriggerStaticData;

				const settings = (await windmillApiRequest.call(
					this,
					'GET',
					requestPath`workspaces/get_settings`,
				)) as WorkspaceSettings;

				const token = randomBytes(24).toString('hex');
				const registeredUrl = withToken(webhookUrl, token);

				await windmillApiRequest.call(this, 'POST', requestPath`workspaces/edit_webhook`, {
					body: { webhook: registeredUrl, events: events.includes('*') ? null : events },
					text: true,
				});

				// Keep the webhook that was there before, unless it was one of ours.
				if (!settings.webhook?.includes(`${TOKEN_PARAM}=`)) {
					staticData.previousWebhook = settings.webhook ?? null;
					staticData.previousEvents = settings.webhook_events ?? null;
				}
				staticData.token = token;
				staticData.registeredUrl = registeredUrl;
				return true;
			},

			async delete(this: IHookFunctions): Promise<boolean> {
				if (this.getNodeParameter('source') !== 'workspace') return true;
				const staticData = this.getWorkflowStaticData('node') as TriggerStaticData;
				try {
					const settings = (await windmillApiRequest.call(
						this,
						'GET',
						requestPath`workspaces/get_settings`,
					)) as WorkspaceSettings;
					// Only touch the workspace webhook if it is still the one this node registered.
					if (settings.webhook === staticData.registeredUrl) {
						await windmillApiRequest.call(this, 'POST', requestPath`workspaces/edit_webhook`, {
							body: {
								webhook: staticData.previousWebhook ?? '',
								events: staticData.previousEvents ?? null,
							},
							text: true,
						});
					}
				} catch (error) {
					this.logger.warn('Could not restore the Windmill workspace webhook', {
						error: (error as Error).message,
					});
					return false;
				}
				delete staticData.token;
				delete staticData.registeredUrl;
				delete staticData.previousWebhook;
				delete staticData.previousEvents;
				return true;
			},
		},
	};

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		const source = this.getNodeParameter('source') as string;
		const res = this.getResponseObject();
		const body = this.getBodyData();

		if (source === 'workspace') {
			const staticData = this.getWorkflowStaticData('node') as TriggerStaticData;
			const token = String((this.getQueryData() as IDataObject)[TOKEN_PARAM] ?? '');
			if (!staticData.token || !safeEqual(token, staticData.token)) {
				res.status(401).json({ message: 'Unauthorized' });
				return { noWebhookResponse: true };
			}
			const events = this.getNodeParameter('events', []) as string[];
			if (!events.includes('*') && events.length > 0 && !events.includes(String(body.type))) {
				return { webhookResponse: { ignored: true } };
			}
		} else {
			const secret = this.getNodeParameter('secret', '') as string;
			if (secret) {
				const headers = this.getHeaderData() as IDataObject;
				const authorization = String(headers.authorization ?? '');
				const provided =
					String(headers[SECRET_HEADER] ?? '') ||
					(authorization.toLowerCase().startsWith('bearer ') ? authorization.slice(7) : '');
				if (!safeEqual(provided, secret)) {
					res.status(401).json({ message: 'Unauthorized' });
					return { noWebhookResponse: true };
				}
			}
		}

		return {
			workflowData: [this.helpers.returnJsonArray(body)],
		};
	}
}
