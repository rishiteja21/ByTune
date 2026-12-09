/**
 * supabase/migrations/0006-user-data-delete.sql on real Postgres (PGlite), after the base schema,
 * with stand-ins for what Supabase provides (the anon/authenticated roles and auth.uid()). Calls
 * run as a signed-in (or signed-out) user would make them, so the access rules are what's tested.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const SCHEMA = readFileSync(new URL("../supabase/schema.sql", import.meta.url), "utf8");
const DELETE = readFileSync(new URL("../supabase/migrations/0006-user-data-delete.sql", import.meta.url), "utf8");
const SUPABASE = `
  create role anon nologin;
  create role authenticated nologin;
  grant usage on schema public to anon, authenticated;
  create schema auth;
  create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated;
`;
const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";

async function database({ withDelete = true } = {}) {
  const db = new PGlite();
  await db.exec(SUPABASE);
  await db.exec(SCHEMA);
  // What the live project has: the tables granted to both roles (before 0006, no DELETE among them).
  await db.exec("grant select, insert, update on public.user_data to anon, authenticated;");
  if (withDelete) {
    await db.exec(DELETE);
    await db.exec(DELETE); // safe to re-run
  }
  for (const id of [ALICE, BOB]) {
    await db.query("insert into auth.users (id) values ($1)", [id]);
    for (const store of ["library", "settings"]) {
      await db.query("insert into public.user_data (user_id, store_name, payload) values ($1, $2, '{}'::jsonb)", [id, store]);
    }
  }
  const as = async (user, sql, params = []) => {
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [user ?? ""]);
    await db.exec(`set role ${user ? "authenticated" : "anon"}`);
    try {
      return await db.query(sql, params);
    } finally {
      await db.exec("reset role");
    }
  };
  const count = async (id) => Number((await db.query("select count(*)::int as n from public.user_data where user_id = $1", [id])).rows[0].n);
  return { db, as, count };
}

test("a signed-in account deletes its own synced rows", async () => {
  const { as, count } = await database();
  const res = await as(ALICE, "delete from public.user_data where user_id = $1 and store_name = any($2)", [ALICE, ["library", "settings"]]);
  assert.equal(res.affectedRows, 2);
  assert.equal(await count(ALICE), 0);
  assert.equal(await count(BOB), 2, "nobody else's rows go");
});

test("another account's rows can't be deleted, signed in or not", async () => {
  const { as, count } = await database();
  const asAlice = await as(ALICE, "delete from public.user_data where user_id = $1", [BOB]);
  assert.equal(asAlice.affectedRows, 0);
  await assert.rejects(as(null, "delete from public.user_data where user_id = $1", [BOB]), /permission denied/);
  assert.equal(await count(BOB), 2);
});

test("before 0006 the same delete removes nothing", async () => {
  const { as, count } = await database({ withDelete: false });
  await assert.rejects(as(ALICE, "delete from public.user_data where user_id = $1", [ALICE]), /permission denied/);
  assert.equal(await count(ALICE), 2);
});
