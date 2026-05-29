import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  schema: './src/database/schema/index.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: {
    url: process.env.DATABASE_URL!,
  },
  // auth-service and backend share one Postgres database (`appdb`) because the
  // backend's domain tables carry FKs into auth-service's `users` table, and
  // Postgres FKs cannot cross databases. They therefore MUST NOT share one
  // migration-tracking table: drizzle-kit `migrate` only stores a single
  // `created_at` high-water mark, so whichever service's latest migration has
  // the larger journal timestamp would cause the other service's `migrate` to
  // conclude it is already up to date and apply nothing. Give each service its
  // own tracking table so their migration histories stay independent.
  migrations: {
    table: '__drizzle_migrations_auth',
  },
});
