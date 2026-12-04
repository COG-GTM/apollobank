# apollobank 🚀

A fullstack GraphQL banking application built using React, Node & TypeScript.

## What's included?

- Login/register
- Dashboard
- Accounts
- Transactions
- Credit cards
- Settings
- Spending for this month chart
- Dummy data generator using faker

![dashboard](images/dashboard.png)

## Technologies used

### Server side

- Apollo Server
- bcryptjs
- cors
- Express
- GraphQL
- faker
- jsonwebtoken
- TypeGraphQL
- TypeORM
- TypeScript
- PostgreSQL

### Client side

- Apollo React Hooks
- FontAwesome Icons
- Material UI
- Recharts
- Formik
- Yup

## Running the app

A root `package.json` provides a single command to start both the server (`:4000`) and client (`:3000`) together with prefixed, color-coded logs.

Before the first start you need Node 18, PostgreSQL running on `localhost:5432` with an `expressbank` database owned by `postgres` / `postgres`, and a `server/.env` with `ACCESS_TOKEN_SECRET` and `REFRESH_TOKEN_SECRET` (any local values; login fails without them). [`SETUP.md`](./SETUP.md) has the commands for macOS and Ubuntu.

First-time setup (installs root, server, and client deps):

```bash
npm install
npm --prefix server install --no-package-lock
npm --prefix client install --no-package-lock
```

> `--no-package-lock` is needed with the committed lockfiles: `npm run install:all` stops in `server/` with `npm error Invalid Version: ^1.2.5`, and installing the client from its lockfile makes `npm start` crash on Node 18 with `ERR_PACKAGE_PATH_NOT_EXPORTED: Package subpath './lib/tokenize'` (`postcss-safe-parser`). Installing without the lockfiles resolves fresh versions within the `package.json` ranges.

Then start everything:

```bash
npm start        # alias for `npm run dev`
```

Other scripts:

- `npm run dev` — same as `npm start`.
- `npm run seed` — seed the database (see below).
- `npm run install:all` — install dependencies in `server/` and `client/` from the lockfiles (currently fails, see above).

For full prerequisites (Node 18, PostgreSQL, env vars), see [`SETUP.md`](./SETUP.md).

## Seeding the database

A seed script is provided to populate the database with example data for development.

Prerequisites: PostgreSQL running locally with the credentials defined in `server/ormconfig.json` (database `expressbank`).

From the `server/` directory (or `npm run seed` from the repo root):

```bash
npm run seed
```

This will:

- Truncate the `users`, `accounts`, `cards`, and `transactions` tables.
- Create a demo user plus 5 randomly generated users (each with 2 accounts, 2 cards, and 10 transactions per account).

Demo login credentials:

- **Email:** `demo@apollobank.com`
- **Password:** `password123`

All generated users share the password `password123`.

## Todo

- [ ] Don't allow the user to destroy an account if they are in debt or their account balance > 0
- [ ] When deleting and destroying an account, alert the user with another dialog to check if they would like to proceed with this action.
- [ ] Update the chart on the dashboard to show spending such that the y axis is the users account balance.
- [ ] Sort transactions by date & sort chart data by date.
- [ ] Fetch exchange rates from an API.

Flag icons made by <a href="https://www.flaticon.com/authors/freepik" title="Freepik">Freepik</a> from <a href="https://www.flaticon.com/" title="Flaticon"> www.flaticon.com</a>
