import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildVacuumSection } from './briefing.js';

const normal = [
  { entity_id: 'sensor.mova_e30_ultra_error', state: 'no_error', attributes: { faults: [], description: 'No error' } },
  { entity_id: 'binary_sensor.mova_e30_ultra_problem', state: 'off', attributes: {} },
  { entity_id: 'sensor.mova_e30_ultra_low_water_warning', state: 'no_warning', attributes: {} },
];

test('vacuum section hidden when all normal, offline or missing', () => {
  assert.equal(buildVacuumSection(normal), null);
  assert.equal(buildVacuumSection(normal.map((s) => ({ ...s, state: 'unavailable' }))), null);
  assert.equal(buildVacuumSection([]), null);
  assert.equal(buildVacuumSection(null), null);
});

test('vacuum section lists error with faults, problem and low water', () => {
  const states = [
    { entity_id: 'sensor.mova_e30_ultra_error', state: 'brush_stuck', attributes: { description: 'Main brush <stuck>', faults: ['brush', { description: 'wheel' }] } },
    { entity_id: 'binary_sensor.mova_e30_ultra_problem', state: 'on', attributes: { type: 'dock' } },
    { entity_id: 'sensor.mova_e30_ultra_low_water_warning', state: 'clean_tank_low', attributes: {} },
  ];
  const out = buildVacuumSection(states);
  assert.match(out, /Error: Main brush &lt;stuck&gt;/);
  assert.match(out, /Faults: brush, wheel/);
  assert.match(out, /Problem reported: dock/);
  assert.match(out, /Low water: clean tank low/);
});
