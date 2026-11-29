import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildVacuumSection } from './briefing.js';

const normal = [
  { entity_id: 'sensor.mova_e30_ultra_status', state: 'charging', attributes: {} },
  { entity_id: 'sensor.mova_e30_ultra_error', state: 'no_error', attributes: { faults: [], description: 'No error' } },
  { entity_id: 'binary_sensor.mova_e30_ultra_problem', state: 'off', attributes: {} },
  { entity_id: 'sensor.mova_e30_ultra_low_water_warning', state: 'no_warning', attributes: {} },
];

test('vacuum section shows only the status line when normal, offline or missing', () => {
  assert.equal(buildVacuumSection(normal), '   Vacuum: connected ✅');
  assert.equal(buildVacuumSection(normal.map((s) => ({ ...s, state: 'unavailable' }))), '   ⚠️ Vacuum: unavailable');
  assert.equal(buildVacuumSection(normal.map((s) => ({ ...s, state: 'unknown' }))), '   ⚠️ Vacuum: unavailable');
  assert.equal(buildVacuumSection([]), '   ⚠️ Vacuum: unavailable');
  assert.equal(buildVacuumSection(null), null);
});

test('vacuum section lists error with faults, problem and low water', () => {
  const states = [
    { entity_id: 'sensor.mova_e30_ultra_status', state: 'error', attributes: {} },
    { entity_id: 'sensor.mova_e30_ultra_error', state: 'brush_stuck', attributes: { description: 'Main brush <stuck>', faults: ['brush', { description: 'wheel' }] } },
    { entity_id: 'binary_sensor.mova_e30_ultra_problem', state: 'on', attributes: { type: 'dock' } },
    { entity_id: 'sensor.mova_e30_ultra_low_water_warning', state: 'clean_tank_low', attributes: {} },
  ];
  const out = buildVacuumSection(states);
  assert.match(out, /^   Vacuum: connected ✅\n/);
  assert.match(out, /Error: Main brush &lt;stuck&gt;/);
  assert.match(out, /Faults: brush, wheel/);
  assert.match(out, /Problem reported: dock/);
  assert.match(out, /Low water: clean tank low/);
});
