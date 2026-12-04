import { defineConfig } from 'drizzle-kit'

// Its migrations: `pnpm exec drizzle-kit generate --config test/testing/fixtures/editorial-probe/drizzle.config.ts` from
// the module's folder (no database needed). Its collections' tables, tracked in its own history table.
export default defineConfig({
  dialect: 'postgresql',
  schema: ['./test/testing/fixtures/editorial-probe/server/collections.generated.sql.ts'],
  out: './test/testing/fixtures/editorial-probe/migrations',
  migrations: { table: '__drizzle_migrations_editorial_probe' },
  strict: true
})
