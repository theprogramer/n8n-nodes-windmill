import type { INodeProperties } from 'n8n-workflow';
import { pathField, returnAllAndLimit, runnableLocator } from '../shared/descriptions';

/** Read-only workspace items: scripts, flows, variables and resources. */
type CatalogResource = 'script' | 'flow' | 'variable' | 'resource';

const labels: Record<CatalogResource, { one: string; many: string }> = {
	script: { one: 'script', many: 'scripts' },
	flow: { one: 'flow', many: 'flows' },
	variable: { one: 'variable', many: 'variables' },
	resource: { one: 'resource', many: 'resources' },
};

function operations(resource: CatalogResource): INodeProperties {
	const { one, many } = labels[resource];
	const getDescription =
		resource === 'variable' || resource === 'resource'
			? `Get the value of a ${one}`
			: `Get a ${one} with its schema`;
	return {
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: [resource] } },
		options: [
			{ name: 'Get', value: 'get', description: getDescription, action: `Get a ${one}` },
			{
				name: 'Get Many',
				value: 'getAll',
				description: `List the ${many} of the workspace`,
				action: `Get many ${many}`,
			},
		],
		default: 'get',
	};
}

function fields(resource: CatalogResource): INodeProperties[] {
	const show = (operation: string) => ({ show: { resource: [resource], operation: [operation] } });
	const target =
		resource === 'script' || resource === 'flow'
			? runnableLocator(resource, show('get'))
			: pathField(resource === 'variable' ? 'Variable' : 'Resource', show('get'));

	const filters: INodeProperties = {
		displayName: 'Filters',
		name: 'filters',
		type: 'collection',
		placeholder: 'Add Filter',
		default: {},
		displayOptions: show('getAll'),
		options: [
			{
				displayName: 'Path Starts With',
				name: 'path_start',
				type: 'string',
				default: '',
				placeholder: 'f/folder/',
			},
		],
	};
	if (resource === 'resource') {
		filters.options!.push({
			displayName: 'Resource Type',
			name: 'resource_type',
			type: 'string',
			default: '',
			placeholder: 'postgresql',
			description: 'Comma-separated list of resource types',
		});
	}

	return [target, ...returnAllAndLimit(show('getAll')), filters];
}

export const catalogDescription: INodeProperties[] = (
	['script', 'flow', 'variable', 'resource'] as CatalogResource[]
).flatMap((resource) => [operations(resource), ...fields(resource)]);
