-- EPIC-01 / Accounts & Authentication — backend additions.
--
-- The `users` / `admins` tables, the `role` / `access_status` enums, AND the
-- `password_resets` table + its `password_resets_user_idx` index are all owned
-- by auth-service, whose migrations run first against the shared `appdb` and
-- create them. drizzle-kit emits them here because backend's schema declares
-- read-only definitions to support foreign-key references; they are stripped
-- from this migration to avoid double-creation (auth-service is the single
-- source of truth).
--
-- The one thing backend adds is the FK from password_resets.user_id → users.id,
-- which auth-service's own migration does not declare. The target table and
-- column both already exist (auth-service ran first), so this ALTER is safe.

ALTER TABLE "password_resets" ADD CONSTRAINT "password_resets_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
