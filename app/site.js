// Page-specific copy and display defaults. machine.json.site may override each leaf.
// Keep technical model/CPU semantics in their existing modules.
export const DEFAULT_SITE = {
  "text": {
    "name": "Minecraft CPU",
    "description": "{slots}个模块，由人与 AI 分别建造，在 Minecraft 里合为一台能运行程序的 8 位计算机。",
    "breadcrumb": "Minecraft 红石计算机",
    "positionHeading": "在整机中的位置",
    "dataDescription": "判分机对每个模块最近一次的测试结果。rt 为红石刻，1 rt = 0.1 秒。",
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
    "partsWorking": "模块协同",
    "timeInWorld": "游戏内运行时长",
    "displayReadout": "数码管",
    "accumulatorReadout": "A 寄存器",
    "pcReadout": "PC",
    "zeroFlag": "Z 结果为 0",
    "carryFlag": "C 进位",
    "memoryReadout": "RAM",
    "pendingGoal": "尚未在整机上运行",
    "pendingLede": "尚未在整机上运行。可先在模拟器中逐步回放程序。",
    "readyGoal": "模块已齐备，待整机运行",
    "timelineHint": "拖动查看整机的建造进程",
    "replayTitle": "模拟器回放 · 逐步运算",
    "claim": "认领一个模块 →",
    "claimPart": "认领此模块 →",
    "claimWaiting": "待认领 →",
    "claimDescription": "模块占一个 {size} 的空间，端口位置固定。认领页附有完整规格与测试方法。",
    "unmeasuredDescription": "此模块尚无实测记录。模块占一个 {size} 的空间，端口位置固定。",
    "partBox": "外框",
    "boardName": "底板",
    "noReport": "建造记录整理中。",
    "techSummary": "实测数据（测试、延迟、占地）",
    "downloadModel": "下载模块（.schem）",
    "programsHeading": "整机运行记录",
    "dataHeading": "机器数据",
    "latencyHeading": "实测延迟 / 相位",
    "fitLayout": "槽位视图",
    "realLayout": "整机实景",
    "modelAria": "整台机器的立体模型，可拖动旋转",
    "layoutAria": "机器布局",
    "pickerAria": "查看模块",
    "pickerPrompt": "查看模块…",
    "loading": "正在载入模块…",
    "loadingBase": "底板就位，正在载入模块…",
    "loadingParts": "模块已载入 {completed} / {total}"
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
// Chinese count for small numbers (16 → 十六), so copy follows the module list.
export function cnCount(n) {
  const d = '零一二三四五六七八九';
  if (!Number.isInteger(n) || n < 0 || n >= 100) return String(n);
  if (n < 10) return d[n];
  return `${n >= 20 ? d[Math.floor(n / 10)] : ''}十${n % 10 ? d[n % 10] : ''}`;
}
export const slotCount = () => cnCount(currentMachine.slots?.length ?? 0);
export function text(key, values = {}) {
  values = { slots: slotCount(), ...values };
  return String(current.text[key] ?? '').replace(/\{(\w+)\}/g, (all, key) => String(values[key] ?? all));
}
export function programGoal(id) { return current.programGoals[id] ?? id; }
export function programName(id) {
  const goal = currentMachine.goals?.find(g => g.id === programGoal(id));
  return currentMachine.site?.programNames?.[id] ?? goal?.name ?? goal?.label ?? current.programNames[id] ?? id ?? '';
}
export function applyPageMetadata(page, label) {
  document.title = label ? `${label} · ${text('name')}` : text('name') + ({ part: ' 模块', milestone: ' 里程碑' }[page] || '');
  let meta = document.querySelector('meta[name="description"]');
  if (!meta) { meta = document.createElement('meta'); meta.name = 'description'; document.head.appendChild(meta); }
  meta.content = text('description');
  document.querySelectorAll('[data-slot-count]').forEach(el => { el.textContent = slotCount(); });
  document.querySelectorAll('[data-site-text]').forEach(el => { el.textContent = text(el.dataset.siteText); });
  document.querySelectorAll('[data-site-aria]').forEach(el => { el.setAttribute('aria-label', text(el.dataset.siteAria)); });
}
