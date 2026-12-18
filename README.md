# Pulse

Slack-inspired real-time chat backend built with Node.js, Express, Socket.IO and PostgreSQL (Prisma).

## Tech stack

- Node.js 20+ / TypeScript (ESM)
- Express 5, Socket.IO 4
- PostgreSQL via Prisma 7 (`@prisma/adapter-pg`)
- JWT auth (`jose`) with refresh sessions, `bcryptjs`
- Zod for config and request validation, Pino for logging
- Vitest + Supertest for tests

## Features

- Auth: register, login, refresh tokens, sessions
- Workspaces with member roles
- Public / private channels and channel membership
- Real-time messaging over Socket.IO (rooms, presence-ready connection registry)
- Rate limiting, CORS, centralized error handling

## Getting started

```bash
# 1. Install dependencies
npm install

# 2. Configure environment
cp .env.example .env
# set JWT_ACCESS_SECRET (openssl rand -base64 48) and change the DB password

# 3. Start Postgres (Docker)
npm run db:up

# 4. Generate the Prisma client and run migrations
npm run db:generate
npm run db:migrate

# 5. Start the dev server (http://localhost:4000)
npm run dev
```

## Scripts

| Script                                          | Description                       |
| ----------------------------------------------- | --------------------------------- |
| `npm run dev`                                   | Dev server with watch mode        |
| `npm run build` / `npm start`                   | Build and run production bundle   |
| `npm test`                                      | Run tests                         |
| `npm run lint` / `npm run typecheck`            | Lint and type-check               |
| `npm run format`                                | Format with Prettier              |
| `npm run db:up` / `db:down`                     | Start / stop Postgres in Docker   |
| `npm run db:migrate` / `db:deploy` / `db:reset` | Prisma migrations                 |
| `npm run db:studio`                             | Open Prisma Studio                |
| `npm run socket:client`                         | Dev Socket.IO test client         |

## Configuration

All settings are environment variables, validated at startup (see [src/config/index.ts](src/config/index.ts) and [.env.example](.env.example)). The server refuses to start on invalid config.

## API

REST endpoints live under `/api/v1`:

- `/auth` - authentication
- `/users` - user profile
- `/workspaces` - workspaces and members
- `/workspaces/:workspaceId/channels` and `/channels` - channels

Socket.IO shares the same HTTP server and authenticates with the access token.

## Project structure

```
src/
  config/       env validation
  db/           Prisma client
  modules/      auth, authz, channels, health, users, workspaces
  routes/       API router
  socket/       Socket.IO server, rooms, handlers
  middleware/   Express middleware
prisma/         schema and migrations
tests/          test suite
scripts/        dev tooling
```
