"""Minimal Sponge v3 .schem writer (gzip NBT), stdlib only."""
import gzip, struct


def _name(s):
    b = s.encode('utf-8')
    return struct.pack('>H', len(b)) + b


def _payload(tag, v):
    if tag == 1: return struct.pack('>b', v)
    if tag == 2: return struct.pack('>h', v)
    if tag == 3: return struct.pack('>i', v)
    if tag == 7: return struct.pack('>i', len(v)) + bytes(v)
    if tag == 8: return _name(v)
    if tag == 9:
        et, items = v
        return struct.pack('>bi', et, len(items)) + b''.join(_payload(et, i) for i in items)
    if tag == 10:
        out = b''
        for k, (t, val) in v.items():
            out += struct.pack('>b', t) + _name(k) + _payload(t, val)
        return out + b'\x00'
    if tag == 11: return struct.pack('>i', len(v)) + b''.join(struct.pack('>i', i) for i in v)
    raise ValueError(tag)


def varint(n):
    out = bytearray()
    while True:
        b = n & 0x7F
        n >>= 7
        if n:
            out.append(b | 0x80)
        else:
            out.append(b)
            return out


class Structure:
    def __init__(self, w, h, d):
        self.w, self.h, self.d = w, h, d
        self.blocks = {}

    def set(self, x, y, z, state):
        if 0 <= x < self.w and 0 <= y < self.h and 0 <= z < self.d:
            if not state.startswith('minecraft:'):
                state = 'minecraft:' + state
            self.blocks[(x, y, z)] = state

    def get(self, x, y, z):
        return self.blocks.get((x, y, z))

    def save(self, path, data_version=4671):
        palette = {'minecraft:air': 0}
        data = bytearray()
        for y in range(self.h):
            for z in range(self.d):
                for x in range(self.w):
                    s = self.blocks.get((x, y, z), 'minecraft:air')
                    if s not in palette:
                        palette[s] = len(palette)
                    data += varint(palette[s])
        schem = {
            'Version': (3, 3), 'DataVersion': (3, data_version),
            'Width': (2, self.w), 'Height': (2, self.h), 'Length': (2, self.d),
            'Offset': (11, [0, 0, 0]),
            'Blocks': (10, {
                'Palette': (10, {k: (3, v) for k, v in palette.items()}),
                'Data': (7, data),
                'BlockEntities': (9, (10, [])),
            }),
        }
        root = struct.pack('>b', 10) + _name('') + _payload(10, {'Schematic': (10, schem)})
        with gzip.open(path, 'wb') as f:
            f.write(root)
        return len(self.blocks)
