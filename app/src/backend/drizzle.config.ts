import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  schema: './src/database/schema/index.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: {
    url: process.env.DATABASE_URL!,
  },
  // See auth-service/drizzle.config.ts for the full rationale: both services
  // migrate into the same `appdb`, so each needs its own tracking table or the
  // shared `created_at` high-water mark makes one service skip all its
  // migrations (the bug that left `rooms` uncreated).
  migrations: {
    table: '__drizzle_migrations_backend',
  },
});
