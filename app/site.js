// Page-specific copy and display defaults. machine.json.site may override each leaf.
// Keep technical model/CPU semantics in their existing modules.
export const DEFAULT_SITE = {
  "text": {
    "name": "Minecraft CPU",
    "description": "一人一块零件，在 Minecraft 里拼出一台能跑程序的 8 位小电脑。",
    "breadcrumb": "在 MC 里搭一台计算机",
    "positionHeading": "它在整台 CPU 里的位置",
    "dataDescription": "判分机对每块零件最近一次的测试结果。rt 是红石刻，1 rt = 0.1 秒。",
    "scaleLabel": "0 — 64 格",
    "blockLabel": "方块数",
    "blockUnit": "方块",
    "timeUnit": "rt",
    "phaseLabel": "相位",
    "latency": "实测 {value} {unit} / {phaseLabel} {phase} {unit}",
    "durationMinutes": "分钟",
    "durationHours": "小时",
    "approximately": "约",
    "peopleCount": "{count} 人",
    "agentCount": "{count} 个 agent",
    "partsWorking": "零件一起工作",
    "timeInWorld": "游戏里跑了这么久",
    "displayReadout": "数码管",
    "accumulatorReadout": "A 寄存器",
    "pcReadout": "PC",
    "zeroFlag": "Z 结果为 0",
    "carryFlag": "C 进位",
    "memoryReadout": "RAM",
    "pendingGoal": "还没在整机上跑通",
    "pendingLede": "还没在整机上跑通。可以先在模拟器里回放程序，看每一步怎样运算。",
    "readyGoal": "零件齐了，可以跑了",
    "timelineHint": "拖动看这台机器一天天长出来",
    "replayTitle": "模拟器回放 · 看程序怎样运算",
    "claim": "认领一块零件 →",
    "claimPart": "认领这一块 →",
    "claimWaiting": "等你来认领 →",
    "claimDescription": "零件是一个 {size} 的盒子，端口位置都是定好的。认领页里有完整的规格和测试方法。",
    "unmeasuredDescription": "这块零件还没有实测记录。零件是一个 {size} 的盒子，端口位置都是定好的。",
    "partBox": "盒子",
    "boardName": "底板",
    "noReport": "这块零件的进展报告还在写。",
    "techSummary": "技术细节（测试数据、延迟、占地）",
    "downloadModel": "下载这块零件（.schem）",
    "programsHeading": "整机跑过的程序",
    "dataHeading": "机器数据",
    "latencyHeading": "实测延迟 / 相位",
    "fitLayout": "槽位视图",
    "realLayout": "整机实景",
    "modelAria": "整台机器的立体模型，可拖动旋转",
    "layoutAria": "机器布局",
    "pickerAria": "查看零件",
    "pickerPrompt": "查看零件…",
    "loading": "正在把零件搬上来…",
    "loadingBase": "底板就位，正在搬入零件…",
    "loadingParts": "零件已搬入 {completed} / {total}"
  },
  "programNames": {
    "mul": "6×7",
    "fact": "5!",
    "calc": "计算器"
  },
  "programGoals": {
    "mul": "mul",
    "fact": "fact",
    "calc": "calc"
  },
  "offlineSlots": [
    "clock"
  ],
  "machineEventSlots": [
    "machine",
    "board",
    "cpu",
    "whole_machine"
  ],
  "display": {
    "phaseTicks": 256,
    "ticksPerMinute": 600,
    "goalDigits": 3
  }
};
let current = DEFAULT_SITE;
let currentMachine = {};
const machines = new Map();
export function loadMachine(base = '') {
  if (!machines.has(base)) machines.set(base, fetch(base + 'data/machine.json', { cache: 'no-cache' }).then(r => {
    if (!r.ok) throw new Error('data/machine.json missing');
    return r.json();
  }));
  return machines.get(base);
}
export function configureSite(machine) {
  currentMachine = machine;
  const s = machine.site || {};
  current = { ...DEFAULT_SITE, ...s,
    text: { ...DEFAULT_SITE.text, ...s.text },
    display: { ...DEFAULT_SITE.display, ...s.display },
    programNames: s.programNames ?? DEFAULT_SITE.programNames,
    programGoals: s.programGoals ?? DEFAULT_SITE.programGoals };
  return current;
}
export const site = () => current;
export function text(key, values = {}) {
  return String(current.text[key] ?? '').replace(/\{(\w+)\}/g, (all, key) => String(values[key] ?? all));
}
export function programGoal(id) { return current.programGoals[id] ?? id; }
export function programName(id) {
  const goal = currentMachine.goals?.find(g => g.id === programGoal(id));
  return currentMachine.site?.programNames?.[id] ?? goal?.name ?? goal?.label ?? current.programNames[id] ?? id ?? '';
}
export function applyPageMetadata(page, label) {
  document.title = label ? `${label} · ${text('name')}` : text('name') + ({ part: ' 零件', milestone: ' 里程碑' }[page] || '');
  let meta = document.querySelector('meta[name="description"]');
  if (!meta) { meta = document.createElement('meta'); meta.name = 'description'; document.head.appendChild(meta); }
  meta.content = text('description');
  document.querySelectorAll('[data-site-text]').forEach(el => { el.textContent = text(el.dataset.siteText); });
  document.querySelectorAll('[data-site-aria]').forEach(el => { el.setAttribute('aria-label', text(el.dataset.siteAria)); });
}
