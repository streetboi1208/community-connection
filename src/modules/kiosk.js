'use strict';
// Kiosk details (Galaxy replacement; Eddie, Nov 14 2026). The kiosk's own routes are in src/routes/kiosk.js;
// this module only adds the columns they need:
//   - kiosks.pin_hash: the coordinator PIN set on the iPad when the kiosk opens (undo check-outs, edit times,
//     check everyone out, close). pin_fails / pin_locked_until slow down guessing.
//   - guest_hours.hours_id: ties guest time to the host's kiosk entry, so undo and time edits fix both.
const name = 'kiosk';
async function migrate(pool) {
  await pool.query(`ALTER TABLE kiosks ADD COLUMN IF NOT EXISTS pin_hash text`);
  await pool.query(`ALTER TABLE kiosks ADD COLUMN IF NOT EXISTS pin_fails int NOT NULL DEFAULT 0`);
  await pool.query(`ALTER TABLE kiosks ADD COLUMN IF NOT EXISTS pin_locked_until timestamptz`);
  await pool.query(`ALTER TABLE guest_hours ADD COLUMN IF NOT EXISTS hours_id int REFERENCES hours(id) ON DELETE CASCADE`);
}
module.exports = { name, migrate };
