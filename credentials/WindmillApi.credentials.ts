import type {
	IAuthenticateGeneric,
	Icon,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class WindmillApi implements ICredentialType {
	name = 'windmillApi';

	displayName = 'Windmill API';

	icon: Icon = {
		light: 'file:../icons/windmill.svg',
		dark: 'file:../icons/windmill.dark.svg',
	};

	documentationUrl = 'https://www.windmill.dev/docs/core_concepts/webhooks#user-token';

	properties: INodeProperties[] = [
		{
			displayName: 'Base URL',
			name: 'baseUrl',
			type: 'string',
			default: 'https://app.windmill.dev',
			placeholder: 'https://windmill.example.com',
			required: true,
			description:
				'URL of your Windmill instance, without the trailing <code>/api</code>. Use https://app.windmill.dev for Windmill Cloud.',
		},
		{
			displayName: 'Workspace',
			name: 'workspace',
			type: 'string',
			default: '',
			placeholder: 'my-workspace',
			required: true,
			description: 'ID of the Windmill workspace (shown in the workspace settings), not its display name',
		},
		{
			displayName: 'Token',
			name: 'token',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
			description:
				'User token created in Windmill under Account settings → Tokens. The trigger node needs a workspace admin token.',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				Authorization: '=Bearer {{$credentials.token}}',
			},
		},
	};

	test: ICredentialTestRequest = {
		request: {
			baseURL: '={{$credentials.baseUrl.replace(/\\/+$/, "")}}/api',
			url: '=/w/{{ toPathSegment($credentials.workspace) }}/users/whoami',
			method: 'GET',
		},
	};
}
