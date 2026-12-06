import type {
	IDataObject,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
	IPollFunctions,
} from 'n8n-workflow';
import { NodeConnectionTypes, requestPath } from 'n8n-workflow';
import { windmillApiRequest, windmillApiRequestAllItems } from '../Windmill/shared/transport';

interface ListedJob extends IDataObject {
	id: string;
	success?: boolean;
}

interface PollStaticData extends IDataObject {
	lastTimeChecked?: string;
}

const MAX_JOBS_PER_POLL = 500;

export class WindmillJobTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Windmill Job Trigger',
		name: 'windmillJobTrigger',
		icon: { light: 'file:../../icons/windmill.svg', dark: 'file:../../icons/windmill.dark.svg' },
		group: ['trigger'],
		version: 1,
		subtitle: '={{"Job " + $parameter["status"]}}',
		description: 'Starts the workflow when a Windmill job completes',
		defaults: {
			name: 'Windmill Job Trigger',
		},
		polling: true,
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [
			{
				name: 'windmillApi',
				required: true,
			},
		],
		properties: [
			{
				displayName: 'Status',
				name: 'status',
				type: 'options',
				options: [
					{ name: 'Any', value: 'any', description: 'Trigger on every completed job' },
					{ name: 'Failed', value: 'failed', description: 'Trigger only on failed jobs' },
					{ name: 'Succeeded', value: 'succeeded', description: 'Trigger only on successful jobs' },
				],
				default: 'any',
			},
			{
				displayName: 'Filters',
				name: 'filters',
				type: 'collection',
				placeholder: 'Add Filter',
				default: {},
				options: [
					{
						displayName: 'Job Kinds',
						name: 'job_kinds',
						type: 'string',
						default: 'script,flow',
						description: 'Comma-separated list such as script, flow, preview. Prefix with ! to exclude.',
					},
					{
						displayName: 'Path',
						name: 'script_path_exact',
						type: 'string',
						default: '',
						placeholder: 'f/folder/name',
						description: 'Only jobs of the script or flow at this exact path (comma-separated list allowed)',
					},
					{
						displayName: 'Path Starts With',
						name: 'script_path_start',
						type: 'string',
						default: '',
						placeholder: 'f/folder/',
					},
					{
						displayName: 'Worker Tag',
						name: 'tag',
						type: 'string',
						default: '',
					},
				],
			},
			{
				displayName: 'Include Result',
				name: 'includeResult',
				type: 'boolean',
				default: true,
				description: 'Whether to fetch the result of each job (one extra request per job)',
			},
		],
	};

	async poll(this: IPollFunctions): Promise<INodeExecutionData[][] | null> {
		const staticData = this.getWorkflowStaticData('node') as PollStaticData;
		const status = this.getNodeParameter('status') as string;
		const filters = this.getNodeParameter('filters', {}) as IDataObject;
		const includeResult = this.getNodeParameter('includeResult', true) as boolean;
		const isManual = this.getMode() === 'manual';

		const now = new Date().toISOString();
		const qs: IDataObject = { running: false };
		for (const [key, value] of Object.entries(filters)) {
			if (value !== '' && value !== undefined && value !== null) qs[key] = value;
		}
		if (!isManual) qs.completed_after = staticData.lastTimeChecked ?? now;

		let jobs = (await windmillApiRequestAllItems.call(
			this,
			requestPath`jobs/list`,
			qs,
			isManual ? 1 : MAX_JOBS_PER_POLL,
		)) as ListedJob[];

		if (!isManual) staticData.lastTimeChecked = now;

		if (status === 'succeeded') jobs = jobs.filter((job) => job.success === true);
		if (status === 'failed') jobs = jobs.filter((job) => job.success === false);
		if (jobs.length === 0) return null;

		if (includeResult) {
			for (const job of jobs) {
				const outcome = (await windmillApiRequest.call(
					this,
					'GET',
					requestPath`jobs_u/completed/get_result_maybe/${job.id}`,
				)) as IDataObject;
				job.result = outcome.result as IDataObject;
			}
		}

		return [this.helpers.returnJsonArray(jobs)];
	}
}
