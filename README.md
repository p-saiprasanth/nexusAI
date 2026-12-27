# NexusAI

A workspace-scoped platform to observe, evaluate and optimize large language model workflows, with structured execution analytics, versioned evaluations and adaptive model routing.

## Features

- **Observability:** execution tracking, traces, latency, token usage, cost analytics and alert rules.
- **Evaluation:** versioned datasets, deterministic and LLM-judge scoring, asynchronous runs and experiment comparisons.
- **Routing:** configurable ranking by quality, latency, cost and reliability; retries, fallbacks and circuit breakers.
- **Platform:** workspace isolation, role-based access control, scoped API keys, encrypted provider credentials and a TypeScript SDK.

## Tech Stack

Next.js 16 · React 19 · TypeScript · PostgreSQL · Drizzle ORM · Zod · Tailwind CSS

## Getting Started

Requires Node.js, a dedicated local PostgreSQL database and a freshly generated encryption key.

```bash
npm ci
cp .env.example .env
# Set DATABASE_URL and NX_ENCRYPTION_KEY in .env
npx drizzle-kit migrate --config=drizzle.local.config.ts
npm run dev
```

Open http://localhost:3000/login. Demo mode provides illustrative data without live provider credentials. Use a fresh local database.

## Testing

| Check | Result |
| --- | --- |
| Unit | 14/14 passed |
| Local PostgreSQL integration | 16/16 passed |
| HTTP end-to-end | 18/18 passed |
| SDK end-to-end | Passed |
| TypeScript / production build | Passed |

Provider HTTP was mocked during tests; live model calls and production deployment have not been verified. See [development and testing guide](DEVELOPMENT.md) for commands and limitations.

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Development, test and deployment guide](DEVELOPMENT.md)
