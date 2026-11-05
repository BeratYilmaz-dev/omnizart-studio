import { describe, it } from 'node:test';
import assert from 'node:assert';
import app from '../src/index.ts';

describe('Default App Initialization & Health (Zero Config)', () => {
  it('responds to /health successfully when no dependencies are explicitly injected', async () => {
    const res = await app.request('/health', {
      method: 'GET',
    });
    assert.strictEqual(res.status, 200);
    const body = await res.json();
    assert.deepStrictEqual(body, { status: 'ok' });
  });

  it('responds to root discovery endpoint successfully', async () => {
    const res = await app.request('/', {
      method: 'GET',
    });
    assert.strictEqual(res.status, 200);
    const body = await res.json() as Record<string, any>;
    assert.strictEqual(body.service, 'omnizart-api');
    assert.strictEqual(body.status, 'healthy');
  });
});

