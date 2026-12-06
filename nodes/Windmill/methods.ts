import type {
	FieldType,
	IDataObject,
	ILoadOptionsFunctions,
	INodeListSearchResult,
	ResourceMapperField,
	ResourceMapperFields,
} from 'n8n-workflow';
import { requestPath } from 'n8n-workflow';
import { getWindmillCredentials, windmillApiRequest, windmillPath } from './shared/transport';

interface ListedRunnable {
	path: string;
	summary?: string;
	description?: string;
}

const PAGE_SIZE = 100;

async function searchRunnables(
	this: ILoadOptionsFunctions,
	kind: 'scripts' | 'flows',
	filter?: string,
	paginationToken?: string,
): Promise<INodeListSearchResult> {
	const page = paginationToken ? Number(paginationToken) : 1;
	const data = (await windmillApiRequest.call(
		this,
		'GET',
		kind === 'scripts' ? requestPath`scripts/list` : requestPath`flows/list`,
		{ qs: { page, per_page: PAGE_SIZE } },
	)) as ListedRunnable[];
	const { baseUrl, workspace } = await getWindmillCredentials.call(this);
	const needle = filter?.toLowerCase().trim();

	const results = (Array.isArray(data) ? data : [])
		.filter(
			(item) =>
				!needle ||
				item.path.toLowerCase().includes(needle) ||
				(item.summary ?? '').toLowerCase().includes(needle),
		)
		.map((item) => ({
			name: item.summary ? `${item.summary} (${item.path})` : item.path,
			value: item.path,
			url: `${baseUrl}/${kind}/get/${item.path}?workspace=${encodeURIComponent(workspace)}`,
		}));

	return {
		results,
		paginationToken: Array.isArray(data) && data.length === PAGE_SIZE ? String(page + 1) : undefined,
	};
}

export async function searchScripts(
	this: ILoadOptionsFunctions,
	filter?: string,
	paginationToken?: string,
): Promise<INodeListSearchResult> {
	return await searchRunnables.call(this, 'scripts', filter, paginationToken);
}

export async function searchFlows(
	this: ILoadOptionsFunctions,
	filter?: string,
	paginationToken?: string,
): Promise<INodeListSearchResult> {
	return await searchRunnables.call(this, 'flows', filter, paginationToken);
}

interface JsonSchemaProperty {
	type?: string;
	format?: string;
	description?: string;
	enum?: unknown[];
	default?: unknown;
}

interface JsonSchema {
	properties?: Record<string, JsonSchemaProperty>;
	required?: string[];
	order?: string[];
}

export function schemaPropertyToFieldType(property: JsonSchemaProperty): FieldType {
	if (Array.isArray(property.enum) && property.enum.length > 0) return 'options';
	switch (property.type) {
		case 'integer':
		case 'number':
			return 'number';
		case 'boolean':
			return 'boolean';
		case 'object':
			return 'object';
		case 'array':
			return 'array';
		case 'string':
			return property.format === 'date-time' ? 'dateTime' : 'string';
		default:
			return 'string';
	}
}

/** Converts the JSON schema Windmill stores for a script or flow into resource mapper fields. */
export function schemaToFields(schema: JsonSchema | undefined | null): ResourceMapperField[] {
	const properties = schema?.properties ?? {};
	const required = new Set(schema?.required ?? []);
	const names = [
		...(schema?.order ?? []).filter((name) => name in properties),
		...Object.keys(properties).filter((name) => !(schema?.order ?? []).includes(name)),
	];

	return names.map((name) => {
		const property = properties[name];
		const type = schemaPropertyToFieldType(property);
		const field: ResourceMapperField = {
			id: name,
			displayName: property.description ? `${name} — ${property.description}` : name,
			required: required.has(name),
			defaultMatch: false,
			display: true,
			canBeUsedToMatch: false,
			type,
		};
		if (type === 'options') {
			field.options = (property.enum ?? []).map((value) => ({
				name: String(value),
				value: value as string | number | boolean,
			}));
		}
		return field;
	});
}

export async function getRunnableArguments(this: ILoadOptionsFunctions): Promise<ResourceMapperFields> {
	const operation = this.getCurrentNodeParameter('operation') as string;
	const kind = operation === 'runFlow' ? 'flow' : 'script';
	const path = this.getCurrentNodeParameter(kind, { extractValue: true }) as string;
	if (!path) {
		return { fields: [], emptyFieldsNotice: `Select a ${kind} first to load its arguments` };
	}

	const resource =
		kind === 'flow'
			? requestPath`flows/get/${windmillPath(this, path)}`
			: requestPath`scripts/get/p/${windmillPath(this, path)}`;
	const runnable = (await windmillApiRequest.call(this, 'GET', resource)) as IDataObject;
	const fields = schemaToFields(runnable.schema as JsonSchema);

	return {
		fields,
		emptyFieldsNotice: fields.length === 0 ? `This ${kind} takes no arguments` : undefined,
	};
}
