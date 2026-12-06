import type {
	IDataObject,
	IExecuteFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';
import { executeOperation } from './actions';
import { getRunnableArguments, searchFlows, searchScripts } from './methods';
import { catalogDescription } from './resources/catalog';
import { jobFields, jobOperations } from './resources/job';

/**
 * Programmatic style: running a job and waiting for it takes several dependent calls
 * (queue the job, then poll its result until it completes or times out), which the
 * declarative routing cannot express.
 */
export class Windmill implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Windmill',
		name: 'windmill',
		icon: { light: 'file:../../icons/windmill.svg', dark: 'file:../../icons/windmill.dark.svg' },
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description: 'Run scripts and flows and read data from Windmill',
		defaults: {
			name: 'Windmill',
		},
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [
			{
				name: 'windmillApi',
				required: true,
			},
		],
		properties: [
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [
					{ name: 'Flow', value: 'flow' },
					{ name: 'Job', value: 'job' },
					{ name: 'Resource', value: 'resource' },
					{ name: 'Script', value: 'script' },
					{ name: 'Variable', value: 'variable' },
				],
				default: 'job',
			},
			...jobOperations,
			...jobFields,
			...catalogDescription,
		],
	};

	methods = {
		listSearch: {
			searchScripts,
			searchFlows,
		},
		resourceMapping: {
			getRunnableArguments,
		},
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];

		for (let i = 0; i < items.length; i++) {
			try {
				const resource = this.getNodeParameter('resource', i) as string;
				const operation = this.getNodeParameter('operation', i) as string;
				const response = await executeOperation.call(this, resource, operation, i);
				const results = Array.isArray(response) ? response : [response];
				returnData.push(
					...results.map((json: IDataObject) => ({ json, pairedItem: { item: i } })),
				);
			} catch (error) {
				if (this.continueOnFail()) {
					returnData.push({
						json: { error: (error as Error).message },
						pairedItem: { item: i },
					});
					continue;
				}
				if (error instanceof NodeApiError) {
					// Returns the same instance: the transport layer already wrapped it.
					throw new NodeApiError(this.getNode(), error as unknown as JsonObject, { itemIndex: i });
				}
				throw new NodeOperationError(this.getNode(), error as Error, { itemIndex: i });
			}
		}

		return [returnData];
	}
}
