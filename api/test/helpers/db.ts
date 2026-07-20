import { migrate } from "drizzle-orm/node-postgres/migrator";
import { sql } from "drizzle-orm";
import { createDb } from "../../src/db";

const URL = process.env.TEST_DATABASE_URL ?? "postgres://arena:arena@localhost:5432/arena";

export async function withTestDb() {
  const { db, pool } = createDb(URL);
  await migrate(db, { migrationsFolder: "./drizzle" });
  async function reset() {
    await db.execute(sql`
      DO $$ DECLARE r RECORD;
      BEGIN
        FOR r IN (SELECT tablename FROM pg_tables WHERE schemaname = 'public'
                  AND tablename <> '__drizzle_migrations') LOOP
          EXECUTE 'TRUNCATE TABLE ' || quote_ident(r.tablename) || ' RESTART IDENTITY CASCADE';
        END LOOP;
      END $$;`);
  }
  return { db, pool, reset };
}
