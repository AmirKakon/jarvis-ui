import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createMessage } from './anthropic.js';

const realFetch = globalThis.fetch;
const realKey = process.env.ANTHROPIC_API_KEY;

afterEach(() => {
  globalThis.fetch = realFetch;
  if (realKey === undefined) delete process.env.ANTHROPIC_API_KEY;
  else process.env.ANTHROPIC_API_KEY = realKey;
});

function stubFetch() {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    return new Response('{}', { status: 200 });
  };
  return calls;
}

test('createMessage posts to the Messages API with key, version and JSON body', async () => {
  const calls = stubFetch();
  const body = { model: 'm', max_tokens: 1, messages: [{ role: 'user', content: 'hi' }] };
  const res = await createMessage(body, { apiKey: 'k-1', timeoutMs: 5_000 });

  assert.equal(res.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.anthropic.com/v1/messages');
  assert.equal(calls[0].init.method, 'POST');
  assert.deepEqual(calls[0].init.headers, {
    'Content-Type': 'application/json',
    'x-api-key': 'k-1',
    'anthropic-version': '2023-06-01',
  });
  assert.deepEqual(JSON.parse(calls[0].init.body), body);
  assert.ok(calls[0].init.signal, 'a timeout signal is attached');
});

test('createMessage reads ANTHROPIC_API_KEY lazily when no key is passed', async () => {
  const calls = stubFetch();
  process.env.ANTHROPIC_API_KEY = 'from-env';
  await createMessage({});
  assert.equal(calls[0].init.headers['x-api-key'], 'from-env');
});
