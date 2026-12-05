"""Exercise browser-independent display and geometry helpers with Node."""
import os
import subprocess
from pathlib import Path

SITE = Path(__file__).resolve().parents[1]


def test_program_display_and_overlay_clearance():
    script = r"""
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const moduleURL = source => 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
const siteURL = moduleURL(readFileSync('app/site.js', 'utf8'));
const S = await import(siteURL);
const D = await import(moduleURL(readFileSync('app/data.js', 'utf8').replaceAll('./site.js', siteURL)));
const L = await import(moduleURL(readFileSync('app/layout.js', 'utf8')));

assert.deepEqual(D.programDuration(72000), { value: '120', unit: '分钟', prefix: '' });
assert.deepEqual(D.programDuration(72001), { value: '2.0', unit: '小时', prefix: '约 ' });
assert.deepEqual(D.programDuration(387072), { value: '10.8', unit: '小时', prefix: '约 ' });
assert.equal(D.programDuration(0).value, '0');
assert.equal(D.programDuration(null).value, '—');
const data = { machine: { people: { human: {}, a: { agent: true }, b: { agent: true },
    hidden: { hidden: true } } }, events: [{ actor: 'a', kind: 'pass' }] };
assert.equal(D.buildersText(data), '1 人 · 2 个 agent');
S.configureSite({ site: { text: { durationHours: '时', approximately: '大约' } } });
assert.deepEqual(D.programDuration(387072), { value: '10.8', unit: '时', prefix: '大约 ' });
S.configureSite({});

for (const key of ['finished_at', 'completed_at', 'ran_at', 'ended_at']) {
  const event = { ts: '2026-12-05T16:00:00Z', detail: { [key]: '2026-12-04T15:59:59Z' } };
  assert.equal(D.fmtProgramDate(event, true), '12 月 4 日 23:59');
  event.detail[key] = '2026-12-04T16:00:00Z';
  assert.equal(D.fmtProgramDate(event, true), '12 月 5 日 00:00');
}
assert.equal(D.fmtProgramDate({ ts: '2026-12-05T16:00:00Z' }), '12 月 6 日');
assert.equal(D.fmtProgramDate({ ts: '2026-12-05T16:00:00Z', detail: {
  finished_at: 'bad', completed_at: '2026-12-04T16:00:00Z', ran_at: '2026-12-05T16:00:00Z'
} }), '12 月 5 日');
assert.equal(D.fmtProgramDate({ ts: '2026-12-05T16:00:00Z', detail: {
  finished_at: '2026-12-04T16:00:00'
} }), '12 月 5 日');

// A real-view label near the left edge of the target cards must move or hide.
// Use both desktop and mobile viewport dimensions, including hover scale.
for (const [width, height, overlay, point] of [
  [1440, 900, { left: 868, right: 1036, top: 40, bottom: 209 }, { x: 820, y: 199 }],
  [390, 300, { left: 200, right: 374, top: 0, bottom: 70 }, { x: 185, y: 65 }],
]) {
  const reserved = { left: overlay.left-18, right: overlay.right+18,
    top: overlay.top-18, bottom: overlay.bottom+18 };
  const pos = L.placeLabel(point, 80, 30, width, height, [reserved], 120);
  assert.ok(!pos || !L.intersects(pos.rect, reserved, 7));
  if (pos) {
    assert.ok(pos.rect.left >= 0 && pos.rect.right <= width);
    assert.ok(pos.rect.top >= 0 && pos.rect.bottom <= height);
  }
}
"""
    # Beijing program dates must be independent of the visitor's local timezone.
    result = subprocess.run(['node', '--input-type=module', '-e', script], cwd=SITE,
                            env={**os.environ, 'TZ': 'America/Los_Angeles'},
                            capture_output=True, encoding='utf-8')
    assert result.returncode == 0, result.stderr
