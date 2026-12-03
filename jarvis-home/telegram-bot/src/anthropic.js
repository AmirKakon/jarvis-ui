// The one place that talks to the Anthropic Messages API: endpoint, API version
// and auth headers. Callers keep their own key checks, timeouts and parsing.

const MESSAGES_URL = 'https://api.anthropic.com/v1/messages';
const API_VERSION = '2023-06-01';

/** POST a Messages API request and return the raw fetch Response. */
export function createMessage(body, { apiKey = process.env.ANTHROPIC_API_KEY, timeoutMs = 60_000 } = {}) {
  return fetch(MESSAGES_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': API_VERSION,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
}
