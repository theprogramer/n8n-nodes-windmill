import type { INodeProperties } from 'n8n-workflow';

export const WINDMILL_PATH_REGEX = '^[ufg]/[^/]+/.+$';

/** Resource locator for a script or a flow, picked from a list or typed as a path. */
export function runnableLocator(
	kind: 'script' | 'flow',
	displayOptions: INodeProperties['displayOptions'],
): INodeProperties {
	const label = kind === 'script' ? 'Script' : 'Flow';
	return {
		displayName: label,
		name: kind,
		type: 'resourceLocator',
		default: { mode: 'list', value: '' },
		required: true,
		displayOptions,
		description: `The ${kind} to use`,
		modes: [
			{
				displayName: 'From List',
				name: 'list',
				type: 'list',
				typeOptions: {
					searchListMethod: kind === 'script' ? 'searchScripts' : 'searchFlows',
					searchable: true,
				},
			},
			{
				displayName: 'By Path',
				name: 'path',
				type: 'string',
				placeholder: kind === 'script' ? 'f/folder/my_script' : 'f/folder/my_flow',
				validation: [
					{
						type: 'regex',
						properties: {
							regex: WINDMILL_PATH_REGEX,
							errorMessage: 'Not a valid Windmill path, e.g. u/alice/name or f/folder/name',
						},
					},
				],
			},
		],
	};
}

export function pathField(
	resourceLabel: string,
	displayOptions: INodeProperties['displayOptions'],
): INodeProperties {
	return {
		displayName: `${resourceLabel} Path`,
		name: 'path',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'f/folder/name',
		displayOptions,
		description: `Path of the ${resourceLabel.toLowerCase()} in the workspace`,
	};
}

export function returnAllAndLimit(
	displayOptions: NonNullable<INodeProperties['displayOptions']>,
): INodeProperties[] {
	return [
		{
			displayName: 'Return All',
			name: 'returnAll',
			type: 'boolean',
			default: false,
			displayOptions,
			description: 'Whether to return all results or only up to a given limit',
		},
		{
			displayName: 'Limit',
			name: 'limit',
			type: 'number',
			typeOptions: { minValue: 1 },
			default: 50,
			displayOptions: { show: { ...displayOptions.show, returnAll: [false] } },
			description: 'Max number of results to return',
		},
	];
}
