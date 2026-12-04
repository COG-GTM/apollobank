# Apollobank — Local Setup

Quick guide to run the stack locally on macOS or Ubuntu.

## Prerequisites

- **Node.js 18.x** (tested on 18.20). If you're on a newer Node, the `--openssl-legacy-provider` flag (used below) keeps `react-scripts@4` working.
- **npm 8+**
- **PostgreSQL 14+** running on `localhost:5432`

```bash
node -v        # v18.x
psql --version # 14+
pg_isready     # accepting connections
```

If you don't have Postgres:

```bash
# macOS
brew install postgresql@14
brew services start postgresql@14

# Ubuntu
sudo apt-get update
sudo apt-get install -y postgresql
sudo service postgresql start
```

## 1. Database

Create a `postgres` superuser and the `expressbank` database. Credentials are hardcoded in `server/ormconfig.json` (`postgres` / `postgres`). They are public local-dev values: only use them on a single-user dev machine, not a shared host.

```bash
# create role if missing
psql -d postgres -c "CREATE ROLE postgres WITH LOGIN SUPERUSER PASSWORD 'postgres';" || true
# create db
createdb -O postgres expressbank
```

On Ubuntu the `postgres` role already exists and your login user has no Postgres role, so run these instead:

```bash
sudo -u postgres psql -d postgres -c "ALTER ROLE postgres WITH PASSWORD 'postgres';"
sudo -u postgres createdb -O postgres expressbank
```

Verify (password `postgres`):

```bash
psql -h localhost -U postgres -d expressbank -c "SELECT 1;"
```

TypeORM is configured with `synchronize: true`, so tables are created automatically on first server start.

## 2. Server

```bash
cd server
cat > .env <<'EOF'
ACCESS_TOKEN_SECRET=apollobank-access-secret-local-dev
REFRESH_TOKEN_SECRET=apollobank-refresh-secret-local-dev
EOF

npm install --no-package-lock
npm run dev
```

Server listens on `http://localhost:4000` (GraphQL at `/graphql`, playground enabled).

> **Note:** plain `npm install` fails with `npm error Invalid Version: ^1.2.5` because of an invalid `minimist` entry in the committed `server/package-lock.json`; `--no-package-lock` skips the lockfile. The `preinstall` hook runs `npx npm-force-resolutions`, which needs network access on first install.

## 3. Client

The server keeps the first terminal busy, so open a second terminal at the repository root:

```bash
cd client
npm install --no-package-lock

NODE_OPTIONS=--openssl-legacy-provider \
TSC_COMPILE_ON_ERROR=true \
ESLINT_NO_DEV_ERRORS=true \
npm start
```

App opens at `http://localhost:3000`.

### Why those env flags?

- `NODE_OPTIONS=--openssl-legacy-provider` — `react-scripts@4` uses Webpack 4, whose hashing breaks on Node 17+ OpenSSL.
- `TSC_COMPILE_ON_ERROR=true` + `ESLINT_NO_DEV_ERRORS=true` — the codebase has pre-existing TS errors (Apollo v2→v3 migration leftovers); these flags let the dev server serve while warnings are reported.

You can put these in `client/.env.development.local` to avoid prefixing every command:

```
TSC_COMPILE_ON_ERROR=true
ESLINT_NO_DEV_ERRORS=true
```

(`NODE_OPTIONS` must still be exported in the shell — CRA doesn't read it from `.env`.)

## 4. First-time use

1. Visit `http://localhost:3000`.
2. Click **Sign Up** to create a user (or run `npm run seed` from the repo root and log in as `demo@apollobank.com` / `password123`; the seed deletes all existing users, accounts, cards and transactions first).
3. Log in → Dashboard.

## Troubleshooting

| Symptom | Fix |
|---|---|
| Blank page, console: `Cannot read properties of undefined (reading 'bind')` in `useQuery.ts` | Apollo v2/v3 client mismatch. Already fixed in `client/src/index.tsx` — make sure imports come from `@apollo/client`. |
| `error:0308010C:digital envelope routines::unsupported` | Add `NODE_OPTIONS=--openssl-legacy-provider` to the `npm start` command. |
| `npm error Invalid Version: ^1.2.5` on `npm install` in `server/` (or `npm run install:all`) | Install each app without its lockfile, from the repo root: `npm --prefix server install --no-package-lock && npm --prefix client install --no-package-lock`. |
| Client `npm start` crashes with `ERR_PACKAGE_PATH_NOT_EXPORTED: Package subpath './lib/tokenize'` | The client was installed from its lockfile. In `client/`: `rm -rf node_modules && npm install --no-package-lock`. |
| `ECONNREFUSED 127.0.0.1:5432` on server start | Postgres isn't running. `brew services start postgresql@14` (macOS) or `sudo service postgresql start` (Ubuntu). |
| `password authentication failed for user "postgres"` | macOS: create the role: `psql -d postgres -c "CREATE ROLE postgres WITH LOGIN SUPERUSER PASSWORD 'postgres';"`, or if it already exists, reset its password: `psql -d postgres -c "ALTER ROLE postgres WITH PASSWORD 'postgres';"`. Ubuntu: set its password: `sudo -u postgres psql -d postgres -c "ALTER ROLE postgres WITH PASSWORD 'postgres';"`. |
| Dev server stuck on `Failed to compile` | TS errors are fatal without `TSC_COMPILE_ON_ERROR=true`. Re-export it and restart. |
| `npx npm-force-resolutions` hangs | Needs network. Or remove it from `server/package.json`'s `preinstall` if you don't need the `minimist` resolution. |

## Restart cheat-sheet

```bash
# terminal 1
cd server && npm run dev

# terminal 2
cd client && NODE_OPTIONS=--openssl-legacy-provider TSC_COMPILE_ON_ERROR=true ESLINT_NO_DEV_ERRORS=true npm start
```
