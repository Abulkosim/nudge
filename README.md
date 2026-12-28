# Nudge

A Telegram bot that helps you remember things you are waiting for from other people, like a reply, a document, an approval or a payment.

## How it works

1. Forward a message to the bot or write something like "Waiting for Aziz to send the design on Friday".
2. The bot suggests what you are waiting for, from whom and when to remind you.
3. You confirm, edit or cancel it.
4. At the reminder time the bot asks if it arrived, with **Received** and **Snooze** buttons.

A small Telegram Mini App shows your open and received items and lets you edit them.

The bot only reads messages you send to it. It never contacts anyone for you.

## Stack

TypeScript, Node.js, Express, grammY, React with Vite and shadcn/ui, PostgreSQL with Prisma, pg-boss for reminder jobs, pnpm workspaces. Hosted on Railway.

## Run locally

You need Node.js 24, pnpm, Docker and a bot token from BotFather.

```bash
pnpm install
cp .env.example .env
docker compose up -d
pnpm --filter @nudge/server db:migrate
pnpm dev
```

Fill in `.env` before starting. At least `DATABASE_URL` and `BOT_TOKEN` are needed.

## Scripts

- `pnpm dev` runs the server and the Mini App
- `pnpm test` runs the tests
- `pnpm lint` and `pnpm typecheck` check the code
- `pnpm build` builds everything

Deploy notes are in [docs/deploy.md](docs/deploy.md). Design decisions are in [docs/decisions](docs/decisions).

## License

[MIT](LICENSE).
