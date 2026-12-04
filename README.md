# LLM gateway

A single API in front of several model providers. Node backend plus a static dashboard.

- **Live demo:** https://princ09.github.io/llm-gateway/ (pick "Live API" to use the Render backend)
- **API:** https://llm-gateway-REPLACE.onrender.com/health

## What it does
- **Routing:** cheapest-first or fastest-first, with automatic fallback to the next provider when one fails (returns 503 only if all fail).
- **Response cache:** LRU, keyed by the normalised prompt. A hit costs 0 tokens.
- **Limits per API key:** token bucket rate limit (429 with retry-after) and a token budget (402 when used up).
- **Usage:** requests, tokens and cost per provider, cache hit rate, per-key usage.
The same `docs/gateway.js` runs in the browser and on the server.

## API
- `POST /v1/complete` `{prompt}` with header `x-api-key`
- `GET /v1/stats`, `GET /v1/providers`, `POST /v1/admin` `{strategy, down:{name:bool}}`

## Run
    npm test
    npm start

## Honest limits
- The three providers are mocks that echo the prompt with fake prices. This project demonstrates the gateway, not model quality. Real providers would be adapters with the same `complete(prompt)` shape.
- Token counts are an estimate (words x 1.3).
- Server state is in memory, shared by all visitors, and resets on restart. Render free sleeps when idle (about 50 s to wake). `/v1/admin` is open, so any visitor can flip providers down in the demo.
- No auto-deploy on Render.
