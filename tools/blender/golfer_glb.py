"""A small GLB writer: skinned meshes, joint clips and images from numpy arrays. Feed the result to tools/models/pack.mjs."""
import json
import struct

import numpy as np

TYPES = {1: 'SCALAR', 2: 'VEC2', 3: 'VEC3', 4: 'VEC4', 16: 'MAT4'}
CODES = {'f': 5126, 'H': 5123, 'I': 5125, 'B': 5121}


class Glb:
    def __init__(self):
        self.bin = bytearray()
        self.j = dict(asset=dict(version='2.0', generator='grand-loop golfer.py'), scene=0, scenes=[dict(nodes=[])], nodes=[], meshes=[], materials=[], accessors=[], bufferViews=[], buffers=[])

    def view(self, raw):
        while len(self.bin) % 4:
            self.bin.append(0)
        self.j['bufferViews'].append(dict(buffer=0, byteOffset=len(self.bin), byteLength=len(raw)))
        self.bin += raw
        return len(self.j['bufferViews']) - 1

    def data(self, a, code='f', bounds=False):
        a = np.asarray(a)
        n = 1 if a.ndim == 1 else a.shape[1]
        a = a.astype(dict(f='<f4', H='<u2', I='<u4', B='u1')[code])
        acc = dict(bufferView=self.view(a.tobytes()), componentType=CODES[code], count=len(a), type=TYPES[n])
        if bounds:
            acc.update(min=np.atleast_1d(a.min(0)).tolist(), max=np.atleast_1d(a.max(0)).tolist())
        self.j['accessors'].append(acc)
        return len(self.j['accessors']) - 1

    def node(self, parent=None, **k):
        self.j['nodes'].append(k)
        i = len(self.j['nodes']) - 1
        if parent is None:
            self.j['scenes'][0]['nodes'].append(i)
        else:
            self.j['nodes'][parent].setdefault('children', []).append(i)
        return i

    def image(self, path, srgb=None):
        for k in ('images', 'textures', 'samplers'):
            self.j.setdefault(k, [])
        self.j['images'].append(dict(bufferView=self.view(open(path, 'rb').read()), mimeType='image/png'))
        if not self.j['samplers']:
            self.j['samplers'].append(dict(magFilter=9729, minFilter=9987, wrapS=33071, wrapT=33071))
        self.j['textures'].append(dict(source=len(self.j['images']) - 1, sampler=0))
        return len(self.j['textures']) - 1

    def material(self, name, color=None, normal=None, orm=None, **k):
        pbr = dict(metallicFactor=k.pop('metal', 1.0), roughnessFactor=k.pop('rough', 1.0), baseColorFactor=k.pop('tint', [1, 1, 1, 1]))
        m = dict(name=name, pbrMetallicRoughness=pbr, **k)
        if color is not None:
            pbr['baseColorTexture'] = dict(index=color)
        if orm is not None:
            pbr['metallicRoughnessTexture'] = dict(index=orm)
            m['occlusionTexture'] = dict(index=orm)
        if normal is not None:
            m['normalTexture'] = dict(index=normal)
        self.j['materials'].append(m)
        return len(self.j['materials']) - 1

    def mesh(self, name, prims):
        """prims: dicts of position, normal, uv, index, material and optionally joints, weights, color."""
        out = []
        for p in prims:
            a = dict(POSITION=self.data(p['position'], bounds=True), NORMAL=self.data(p['normal']))
            if 'uv' in p:
                a['TEXCOORD_0'] = self.data(p['uv'])
            if 'color' in p:
                a['COLOR_0'] = self.data(p['color'])
            if 'joints' in p:
                a.update(JOINTS_0=self.data(p['joints'], 'B'), WEIGHTS_0=self.data(p['weights']))
            idx = np.asarray(p['index']).ravel()
            out.append(dict(attributes=a, indices=self.data(idx, 'H' if len(p['position']) < 65536 else 'I'), material=p['material']))
        self.j['meshes'].append(dict(name=name, primitives=out))
        return len(self.j['meshes']) - 1

    def skin(self, joints, inverse_bind, root):
        self.j.setdefault('skins', []).append(dict(joints=joints, inverseBindMatrices=self.data(np.asarray(inverse_bind).transpose(0, 2, 1).reshape(-1, 16)), skeleton=root))
        return len(self.j['skins']) - 1

    def clip(self, name, times, tracks):
        """tracks: (node, 'rotation' | 'translation', values)."""
        t = self.data(np.asarray(times, float), bounds=True)
        s, c = [], []
        for node, path, v in tracks:
            s.append(dict(input=t, output=self.data(v), interpolation='LINEAR'))
            c.append(dict(sampler=len(s) - 1, target=dict(node=node, path=path)))
        self.j.setdefault('animations', []).append(dict(name=name, samplers=s, channels=c))

    def save(self, path):
        while len(self.bin) % 4:
            self.bin.append(0)
        self.j['buffers'] = [dict(byteLength=len(self.bin))]
        js = json.dumps(self.j, separators=(',', ':'), default=float).encode()
        js += b' ' * (-len(js) % 4)
        with open(path, 'wb') as f:
            f.write(struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(self.bin)))
            f.write(struct.pack('<II', len(js), 0x4E4F534A) + js)
            f.write(struct.pack('<II', len(self.bin), 0x004E4942) + self.bin)
