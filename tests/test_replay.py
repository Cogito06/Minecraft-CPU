"""The step-by-step replays must be the programs the machine really ran."""
import json
import shutil
import subprocess
from pathlib import Path

import pytest

SITE = Path(__file__).resolve().parents[1]
RUN = """
import fs from 'fs';
const { assemble, makeMachine, step } = await import(process.argv[1]);
const j = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const m = makeMachine(assemble(j.program).words, j.ram_init);
for (let n = 0; !m.halted && n < 5000; n++) step(m);
console.log(JSON.stringify([m.a, m.retired]));
"""


@pytest.mark.skipif(not shutil.which('node'), reason='needs node')
@pytest.mark.parametrize('goal', ['mul', 'fact'])
def test_replay_matches_the_recorded_run(goal):
    path = SITE / 'data/milestones' / f'{goal}.json'
    detail = json.loads(path.read_text(encoding='utf-8'))['hardware_run']['detail']
    out = subprocess.run(['node', '--input-type=module', '-e', RUN, (SITE / 'app/cpu.js').as_uri(), str(path)],
                         capture_output=True, text=True, check=True).stdout
    assert json.loads(out) == [detail['result'], detail['retired']]
