import { describe, expect, it } from 'vitest';
import { WindmillApi } from '../credentials/WindmillApi.credentials';

describe('Windmill API credentials', () => {
	const credential = new WindmillApi();
	it('uses a bearer token and hides it', () => {
		expect(credential.authenticate.properties.headers).toEqual({
			Authorization: '=Bearer {{$credentials.token}}',
		});
		expect(credential.properties.find((p) => p.name === 'token')?.typeOptions?.password).toBe(true);
	});
	it('tests against whoami in the workspace', () => {
		expect(credential.test.request.url).toContain('/users/whoami');
		expect(credential.test.request.baseURL).toContain('/api');
	});
});
