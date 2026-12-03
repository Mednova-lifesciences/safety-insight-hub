import pg from "pg";
import assert from "node:assert/strict";
const config = {
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
  connectionTimeoutMillis: 15000,
};
const setup = new pg.Client(config);
await setup.connect();
try {
  const user = (
    await setup.query("select id from profiles where email='test.coordinator@test.mednovalife.com'")
  ).rows[0];
  assert.ok(user);
  const connection = async () => {
    const c = new pg.Client(config);
    await c.connect();
    await c.query("begin");
    await c.query("select set_config('request.jwt.claim.sub',$1,true)", [user.id]);
    await c.query("set local role authenticated");
    return c;
  };
  const clients = await Promise.all(Array.from({ length: 8 }, connection));
  try {
    const ids = await Promise.all(
      clients.map(
        async (c) =>
          (
            await c.query("select pv_create_case($1) id", [
              { patientIdentifier: "SYNTHETIC-CONCURRENCY", reactions: [], suspectProducts: [] },
            ])
          ).rows[0].id,
      ),
    );
    assert.equal(new Set(ids).size, 8);
    await Promise.all(clients.map((c) => c.query("rollback")));
    console.log(
      "Eight independent PostgreSQL connections allocated unique case IDs; fixture inserts rolled back.",
    );
  } finally {
    await Promise.all(clients.map((c) => c.end()));
  }
} finally {
  await setup.end();
}
