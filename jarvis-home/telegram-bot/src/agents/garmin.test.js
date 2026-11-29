import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getGarminSummary } from './garmin.js';

const s = (entity_id, state) => ({ entity_id, state, attributes: {} });

test('garmin summary finds device-named entities (sensor.garmin_<device>_*)', async () => {
  const p = 'sensor.garmin_forerunner_255_';
  const res = await getGarminSummary([
    s(`${p}sleep_body_battery_change`, '37'),
    s(`${p}body_battery`, '86'),
    s(`${p}body_battery_lowest`, '49'),
    s(`${p}body_battery_highest`, '92'),
    s(`${p}sleep_score`, '73'),
    s(`${p}resting_heart_rate`, '50'),
  ]);
  assert.equal(res.ok, true);
  assert.match(res.text, /Body Battery: <b>86%<\/b> \(49–92\)/);
  assert.match(res.text, /score 73/);
  assert.match(res.text, /RHR 50 bpm/);
});

test('garmin summary is not ok without garmin entities', async () => {
  const res = await getGarminSummary([s('sensor.other', '1')]);
  assert.equal(res.ok, false);
});
