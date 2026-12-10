"""The floor plan draws every real link, in the streets, without touching a part."""
import json
import shutil
import subprocess
from pathlib import Path

import pytest

SITE = Path(__file__).resolve().parents[1]
CHECK = """
import { readFileSync } from 'node:fs';
const [layout, data] = process.argv.slice(-2);
const { boardLayout, wireTags } = await import(layout);
const M = JSON.parse(readFileSync(data, 'utf8'));
const slots = M.slots.map(s => ({ ...s, at: [0, 0], size: [...s.size] }));
const P = boardLayout(slots, M.links);
let over = 0, slanted = 0;
for (const { pts } of P.pieces) for (let k = 1; k < pts.length; k++) {
  const [a, b] = [pts[k - 1], pts[k]], n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) * 2);
  if (a[0] !== b[0] && a[1] !== b[1]) slanted++;
  for (let t = 0; t <= n; t++) {
    const x = a[0] + (b[0] - a[0]) * t / n, z = a[1] + (b[1] - a[1]) * t / n;
    if (slots.some(s => x > s.at[0] + .01 && x < s.at[0] + s.size[0] - .01 && z > s.at[1] + .01 && z < s.at[1] + s.size[2] - .01)) { over++; break; }
  }
}
const pins = P.pads.map(p => p.at.join());
console.log(JSON.stringify({ routes: P.routes.length, failed: P.failed.length, over, slanted,
  sharedPins: pins.length - new Set(pins).size, hops: P.hops.length,
  tags: wireTags(slots, P, 14, 6).map(t => t.role) }));
"""


@pytest.mark.skipif(not shutil.which('node'), reason='node is not installed')
def test_every_link_is_routed_in_the_streets():
    data = SITE / 'data' / 'machine.json'
    out = subprocess.run(
        ['node', '--input-type=module', '-e', CHECK, '--', (SITE / 'app' / 'layout.js').as_uri(), str(data)],
        capture_output=True, text=True, encoding='utf-8', check=True).stdout
    got = json.loads(out)
    assert got['routes'] == len(json.loads(data.read_text(encoding='utf-8'))['links'])
    assert (got['failed'], got['over'], got['slanted'], got['sharedPins']) == (0, 0, 0, 0)
    assert got['hops'] <= 16
    assert set(got['tags']) == {'data', 'addr', 'ctrl'}
