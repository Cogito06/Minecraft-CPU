"""Generate sample .schem modules for the page preview (stand-ins until real modules arrive)."""
import random, sys, os
from schem_write import Structure

OUT = sys.argv[1]
os.makedirs(OUT, exist_ok=True)

SIZES = {
    'arithmetic': (68, 32, 64), 'logic': (68, 32, 48), 'shifter': (68, 32, 48),
    'a_flags': (68, 32, 48), 'pc': (68, 32, 48), 'decoder': (68, 32, 96),
    'rom': (68, 32, 128), 'ram': (132, 32, 128), 'keyboard': (68, 32, 48),
    'display': (68, 32, 64), 'clock': (68, 32, 48),
}
LANE = lambda i: 4 + 4 * (i % 16)


def ports(s, n_in, n_out):
    W, H, D = s.w, s.h, s.d
    for i in range(n_in):
        x, y = LANE(i), 4 + 4 * (i // 16)
        s.set(x, y - 1, 0, 'stone'); s.set(x, y, 0, 'redstone_wire')
        s.set(x, y - 1, 1, 'stone'); s.set(x, y, 1, 'redstone_wire')
        s.set(x, y - 1, 2, 'stone'); s.set(x, y, 2, 'repeater[facing=north,delay=1]')
    for i in range(n_out):
        x, y = LANE(i), 4 + 4 * (i // 16)
        s.set(x, y - 1, D - 4, 'stone'); s.set(x, y, D - 4, 'redstone_lamp[lit=false]')
        s.set(x, y - 1, D - 3, 'stone'); s.set(x, y, D - 3, 'repeater[facing=north,delay=1]')
        s.set(x, y - 1, D - 2, 'stone'); s.set(x, y, D - 2, 'redstone_wire')
        s.set(x, y - 1, D - 1, 'stone'); s.set(x, y, D - 1, 'redstone_wire')


def wire_line(s, x0, z0, x1, z1, y=4, base='stone'):
    if x0 == x1:
        for z in range(min(z0, z1), max(z0, z1) + 1):
            s.set(x0, y - 1, z, base); s.set(x0, y, z, 'redstone_wire')
    else:
        for x in range(min(x0, x1), max(x0, x1) + 1):
            s.set(x, y - 1, z0, base); s.set(x, y, z0, 'redstone_wire')


def slice_module(profile, n_in, n_out, seed, towers=0.35, chain=True):
    W, H, D = SIZES[profile]
    s = Structure(W, H, D)
    r = random.Random(seed)
    lanes = max(n_in if n_in <= 16 else 16, n_out)
    lanes = min(lanes, 16)
    cols = list(range(4, 4 + 4 * lanes - 2, 2))
    for ci, x in enumerate(cols):
        i = ci // 2
        z = 3 + r.randint(0, 3)
        while z < D - 5:
            kind = r.random()
            if kind < 0.45:
                s.set(x, 3, z, 'stone'); s.set(x, 4, z, 'redstone_wire')
                if r.random() < 0.25:
                    s.set(x, 4, z, f'repeater[facing=north,delay={r.randint(1,2)}]')
                z += 1
            elif kind < 0.45 + towers:
                h = r.randint(2, 9)
                for y in range(3, 3 + h):
                    s.set(x, y, z, r.choice(['white_wool', 'stone', 'white_wool']))
                s.set(x, 3 + h, z, 'redstone_wire')
                if r.random() < 0.6:
                    s.set(x + 1, 3 + r.randint(1, h - 1), z, 'redstone_wall_torch[facing=east,lit=true]')
                if r.random() < 0.3:
                    s.set(x - 1, 3, z, 'stone'); s.set(x - 1, 4, z, 'redstone_torch[lit=false]')
                z += 2
            elif kind < 0.9:
                s.set(x, 3, z, 'stone'); s.set(x, 4, z, 'comparator[facing=north,mode=compare]')
                z += 1
            else:
                s.set(x, 4, z, 'redstone_block')
                z += 2
        if chain and ci % 2 == 0 and i < lanes - 1:
            for zc in r.sample(range(8, D - 8), 2):
                for xx in range(x + 1, LANE(i + 1)):
                    s.set(xx, 5, zc, 'glass'); s.set(xx, 6, zc, 'redstone_wire')
    ports(s, n_in, n_out)
    return s


def rom_module():
    W, H, D = SIZES['rom']
    s = Structure(W, H, D)
    r = random.Random(7)
    words = [r.randrange(4096) for _ in range(128)]
    for a in range(0, 120, 1):
        z = 4 + a
        if z >= D - 5: break
        for b in range(12):
            x = 4 + 5 * b
            s.set(x, 3, z, 'stone')
            if words[a] >> b & 1:
                s.set(x, 4, z, 'redstone_torch[lit=true]')
            else:
                s.set(x, 4, z, 'white_wool')
            if z % 2 == 0:
                s.set(x + 1, 3, z, 'stone'); s.set(x + 1, 4, z, 'redstone_wire')
    ports(s, 7, 12)
    return s


def ram_module():
    W, H, D = SIZES['ram']
    s = Structure(W, H, D)
    r = random.Random(11)
    for cell in range(64):
        cx, cz = cell % 8, cell // 8
        x0, z0 = 4 + cx * 16, 6 + cz * 14
        for bit in range(8):
            x = x0 + (bit % 4) * 3
            z = z0 + (bit // 4) * 5
            s.set(x, 3, z, 'stone'); s.set(x, 4, z, 'repeater[facing=east,delay=1,locked=false]')
            s.set(x, 3, z + 1, 'stone'); s.set(x, 4, z + 1, 'redstone_wire')
            s.set(x + 1, 3, z + 1, 'white_wool')
            s.set(x + 1, 4, z + 1, 'redstone_torch[lit=%s]' % ('true' if r.random() < .5 else 'false'))
            s.set(x, 3, z + 2, 'stone'); s.set(x, 4, z + 2, 'comparator[facing=south,mode=compare]')
    ports(s, 17, 8)
    return s


SEG = {'a': [(1, 6), (2, 6), (3, 6)], 'b': [(4, 5), (4, 4)], 'c': [(4, 2), (4, 1)], 'd': [(1, 0), (2, 0), (3, 0)],
       'e': [(0, 2), (0, 1)], 'f': [(0, 5), (0, 4)], 'g': [(1, 3), (2, 3), (3, 3)]}
DIGITS = {'0': 'abcdef', '4': 'bcfg', '2': 'abdeg'}


def display_module():
    W, H, D = SIZES['display']
    s = Structure(W, H, D)
    # three upright digits on the south face, facing south (towards the viewer)
    for k, ch in enumerate('042'):
        x0 = 8 + k * 18
        zf = D - 8
        for x in range(x0 - 1, x0 + 12):
            for y in range(2, 19):
                s.set(x, y, zf - 1, 'stone')
        on = DIGITS[ch]
        for seg, cells in SEG.items():
            for (cx, cy) in cells:
                for dx in range(2):
                    for dy in range(2):
                        lit = 'true' if seg in on else 'false'
                        s.set(x0 + cx * 2 + dx, 3 + cy * 2 + dy, zf, f'redstone_lamp[lit={lit}]')
        for z in range(4, zf - 1):
            if z % 3 == 0:
                for b in range(7):
                    s.set(x0 + b, 3, z, 'stone'); s.set(x0 + b, 4, z, 'redstone_wire')
            if z % 7 == 0:
                s.set(x0 + 9, 3, z, 'white_wool'); s.set(x0 + 9, 4, z, 'white_wool'); s.set(x0 + 9, 5, z, 'redstone_torch[lit=true]')
    ports(s, 13, 0)
    return s


def keyboard_module():
    W, H, D = SIZES['keyboard']
    s = slice_module('keyboard', 19, 10, 21, towers=0.2)
    for k in range(16):
        x, z = 8 + (k % 4) * 14, 10 + (k // 4) * 8
        for dx in range(3):
            for dz in range(3):
                s.set(x + dx, 9, z + dz, 'redstone_lamp[lit=%s]' % ('true' if k == 6 else 'false'))
    return s


def clock_module():
    W, H, D = SIZES['clock']
    s = Structure(W, H, D)
    cx, cz, R = 34, 24, 15
    import math
    for t in range(0, 360, 5):
        a = math.radians(t)
        x, z = round(cx + R * math.cos(a)), round(cz + R * math.sin(a))
        s.set(x, 3, z, 'stone')
        s.set(x, 4, z, 'repeater[facing=east,delay=4]' if t % 20 == 0 else 'redstone_wire')
    for i in range(8):
        a = math.radians(i * 45)
        for d in range(2, R):
            x, z = round(cx + d * math.cos(a)), round(cz + d * math.sin(a))
            s.set(x, 3, z, 'white_wool'); s.set(x, 4, z, 'redstone_wire')
        s.set(cx, 3, cz, 'redstone_block')
    ports(s, 2, 8)
    return s


MODULES = {
    'arith': lambda: slice_module('arithmetic', 17, 9, 1),
    'acc': lambda: slice_module('a_flags', 13, 10, 2, towers=.25),
    'pc': lambda: slice_module('pc', 11, 7, 3, towers=.3),
    'decode': lambda: slice_module('decoder', 18, 16, 4, towers=.45),
    'rom': rom_module,
    'ram': ram_module,
    'clock': clock_module,
    'keys': keyboard_module,
    'display': display_module,
    'logic': lambda: slice_module('logic', 17, 8, 5, towers=.2),
    'shift': lambda: slice_module('shifter', 9, 9, 6, towers=.15),
}

for name in (sys.argv[2:] or MODULES):
    n = MODULES[name]().save(os.path.join(OUT, name + '.schem'))
    print(name, n, 'blocks')
