"""Blender 4.5: rebuilds the kitten from kit.npz + rig.blend, warps it to Benny's adult proportions, and poses it.

Units are metres of the kitten file; z up, he looks along -y, +x is his left. One warp moves everything (skin, bones, eyes, teeth).
"""
import math

import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector

from marks import MOVES

EYE = np.array([0.0140, -0.1070, 0.0960])


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def ball(p, c, r0, r1, squash=(1, 1, 1)):
    """1 near c, fading to 0 between r0 and r1."""
    return smooth(r1, r0, np.linalg.norm((p - np.array(c)) / np.array(squash), axis=1))


def _bend():
    """Smooth bending of space that carries the listed places by the listed moves."""
    at, by = [], []
    for (x, y, z), (a, b, c) in MOVES:
        for s in (1, -1) if x else (1,):
            at.append((s * x, y, z)), by.append((s * a, b, c))
    at, by = np.array(at), np.array(by) / 1000
    far = np.linalg.norm(at[:, None] - at[None], axis=2)
    return at, np.linalg.solve(far + 0.0006 * np.eye(len(at)), by)


def bend(p, table=_bend()):
    at, w = table
    out = np.zeros_like(p)
    for i in range(0, len(p), 20000):
        out[i : i + 20000] = np.linalg.norm(p[i : i + 20000, None] - at[None], axis=2) @ w
    return p + out * (smooth(-0.050, -0.064, p[:, 1]) * smooth(0.050, 0.062, p[:, 2]))[:, None]


def grow_up(p):
    """Kitten space to Benny space."""
    p = np.array(p, np.float64).reshape(-1, 3)
    s = np.where(p[:, 0] < 0, -1.0, 1.0)
    q = p * np.stack([s, np.ones_like(s), np.ones_like(s)], 1)  # fold onto his left side
    d = np.zeros_like(q)
    # Muzzle: broad and firm, but not longer.
    c = np.array([0, -0.112, 0.0795])
    w = ball(q, c, 0.006, 0.0215)
    d += w[:, None] * (q - c) * [0.44, 0.10, 0.20]
    w = ball(q, [0.007, -0.116, 0.0745], 0.003, 0.0125)
    d += w[:, None] * [0.0016, -0.0002, -0.0004]
    # Wide nose bridge.
    d[:, 0] += ball(q, [0, -0.117, 0.090], 0.003, 0.0125) * q[:, 0] * 0.22
    # Chin.
    d += ball(q, [0, -0.114, 0.0695], 0.003, 0.0145)[:, None] * [0, -0.0008, -0.0022]
    # Jowls.
    d += ball(q, [0.026, -0.090, 0.081], 0.006, 0.027)[:, None] * [0.0058, -0.0015, -0.0015]
    # Longer from eye to chin than a kitten.
    d[:, 2] -= 0.0030 * smooth(0.0915, 0.0800, q[:, 2]) * smooth(-0.092, -0.108, q[:, 1]) * smooth(0.030, 0.014, q[:, 0])
    # Big eyes.
    d += ball(q, EYE, 0.0080, 0.0135)[:, None] * (q - EYE) * [0.07, 0, 0.02]
    # A lower forehead.
    d[:, 2] -= 0.0035 * smooth(0.108, 0.126, q[:, 2]) * smooth(0.026, 0.017, q[:, 0]) * smooth(-0.045, -0.06, q[:, 1])
    # Ears a little smaller and further apart.
    base, tip = np.array([0.0275, -0.080, 0.1135]), np.array([0.0395, -0.088, 0.142])
    ax = (tip - base) / np.linalg.norm(tip - base)
    k = smooth(-0.1, 0.45, ((q - base) @ ax) / 0.031) * smooth(0.013, 0.022, q[:, 0]) * smooth(-0.045, -0.062, q[:, 1])
    d += k[:, None] * ((q - base) * [-0.04, -0.04, 0.03] + [0.0008, 0, -0.0004])
    # ... and they taper to a point.
    t = ((q - base) @ ax) / 0.031
    off = (q - base) - ((q - base) @ ax)[:, None] * ax
    d -= (k * 0.42 * smooth(0.35, 1.05, t))[:, None] * off
    # Skull a touch wider.
    head = smooth(-0.045, -0.075, q[:, 1]) * smooth(0.055, 0.068, q[:, 2])
    d[:, 0] += head * q[:, 0] * 0.05
    # Neater paws.
    for c, k in (([0.026, -0.050, 0.004], smooth(-0.02, -0.03, q[:, 1])), ([0.026, 0.033, 0.004], smooth(0.0, 0.01, q[:, 1]))):
        d += (k * smooth(0.024, 0.013, q[:, 2]))[:, None] * (q - c) * [-0.32, -0.26, -0.12]
    # Short round toes.
    d[:, 1] += smooth(0.024, 0.013, q[:, 2]) * np.maximum(0, -0.054 - q[:, 1]) * 0.55 * smooth(-0.02, -0.03, q[:, 1])
    q = q + d
    q[:, 0] *= s
    q = bend(q)
    q[:, 0] *= s
    # The inner edge of his ear runs into the crown without a step.
    q[:, 2] += 0.0022 * ball(q, [0.0142, -0.0915, 0.1218], 0.0025, 0.0085)
    # Between his ears the crown rises.
    q[:, 2] += 0.0026 * smooth(0.112, 0.120, q[:, 2]) * smooth(0.0175, 0.0100, q[:, 0]) * smooth(-0.060, -0.075, q[:, 1])
    # A thick neck, to carry the ruff.
    c = np.array([0, -0.030, 0.072])
    w = ball(q, c, 0.015, 0.050) * smooth(-0.068, -0.050, q[:, 1])
    q = q + w[:, None] * (q - c) * [0.44, 0.14, 0.24]
    # A deep chest.
    c = np.array([0, -0.030, 0.045])
    q = q + (ball(q, c, 0.012, 0.042) * smooth(0.016, 0.030, q[:, 2]))[:, None] * (q - c) * [0.20, 0.34, 0.05]
    # His body is an adult's: half as big again next to the head.
    g = np.maximum((q[:, 1] + 0.070) / 0.036, (0.068 - q[:, 2]) / 0.022)
    w = smooth(0, 1, g)
    piv = np.array([0, -0.062, 0.088])
    q = q + (w * 0.62)[:, None] * (q - piv) * [1.28, 0.95, 1.12]
    q[:, 0] *= s
    return q


def mittens(p):
    """Rounds his paws: under all that fur the toes are only hinted at. Skin between the toes comes out, toe tips go in."""
    p = p.copy()
    for s in (1, -1):
        for lo, hi in ((-1, 0), (0, 1)):  # front, back
            k = (p[:, 2] < -0.022) & (p[:, 0] * s > 0) & (p[:, 1] > lo) & (p[:, 1] < hi)
            q = p[k]
            a, b = np.percentile(q, 4, 0), np.percentile(q, 96, 0)
            c, r = np.array([*(a + b)[:2] / 2, -0.0455]), np.array([*(b - a)[:2] / 2, 0.0118]) * [1.0, 0.96, 1.0]
            u = (q - c) / r
            n = np.sum(np.abs(u) ** 2.4, 1, keepdims=True) ** (1 / 2.4) + 1e-6
            at = c + (q - c) / n
            at[:, 2] = np.maximum(at[:, 2], -0.0566)
            p[k] += (at - q) * (0.74 * smooth(-0.030, -0.040, q[:, 2]))[:, None]
    return p


def faces(flat):
    out, i = [], 0
    while i < len(flat):
        out.append(flat[i + 1 : i + 1 + flat[i]].tolist())
        i += 1 + flat[i]
    return out


def add_mesh(name, v, f, mat=None, uv=None):
    me = bpy.data.meshes.new(name)
    me.from_pydata(v.tolist(), [], faces(f))
    me.polygons.foreach_set("use_smooth", np.ones(len(me.polygons), bool))
    if mat is not None:
        me.polygons.foreach_set("material_index", mat)
    if uv is not None:
        me.uv_layers.new(name="UVMap").data.foreach_set("uv", uv.ravel())
    o = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(o)
    return o


class Cat:
    def __init__(self, kit, rig_file):
        d = self.d = dict(np.load(kit))
        with bpy.data.libraries.load(rig_file) as (a, b):
            b.objects = ["kitten_rig_new"]
        rig = self.rig = b.objects[0]
        rig.parent = None
        bpy.context.scene.collection.objects.link(rig)
        bpy.context.view_layer.objects.active = rig
        bpy.ops.object.mode_set(mode="EDIT")
        eb = rig.data.edit_bones
        for b in eb:
            b.use_connect = False
        old = {b.name: (np.array(b.head), np.array(b.tail)) for b in eb}
        for b in eb:
            h, t = old[b.name]
            H = grow_up(h)[0]
            # Small handles only move; real bones stretch with the flesh.
            T = grow_up(t)[0] if b.use_deform and not b.name.startswith("eye.") else H + (t - h)
            if b.name.startswith("eye.") and b.name[-3:] in ("003", "004"):
                T = grow_up(t)[0]
            b.head, b.tail = H, T
        bpy.ops.object.mode_set(mode="OBJECT")
        rig.data.bones["face"].use_deform = True  # carries his upper teeth

        base = mittens(grow_up(d["body_v"]))
        body = self.body = add_mesh("body", base, d["body_f"], d["body_m"], d["body_uv"])
        body.shape_key_add(name="Basis")
        self.keys = {}
        for k in d:
            if k.startswith("key_") and k[4:] not in ("neweyes", "neweyes2", "new ears", "new nose", "desymmetry", "fix celo"):
                sk = body.shape_key_add(name=k[4:])
                sk.data.foreach_set("co", mittens(grow_up(d["body_v"] + d[k])).astype(np.float32).ravel())
                sk.slider_min, sk.slider_max = -5, 5
                self.keys[k[4:]] = sk
        for i, g in enumerate(d["body_groups"]):
            vg = body.vertex_groups.new(name=str(g))
            w = d["body_w"][:, i]
            for v in np.nonzero(w > 1e-4)[0]:
                vg.add([int(v)], float(w[v]), "REPLACE")
        m = body.modifiers.new("rig", "ARMATURE")
        m.object = rig
        m = body.modifiers.new("soft", "SMOOTH")
        m.factor, m.iterations, m.vertex_group = 0.5, 10, "smooth"

        m = body.modifiers.new("sub", "SUBSURF")
        m.levels = m.render_levels = 2

        self.parts = {}
        for name, bone in (("eyeL", "eye.L"), ("eyeR", "eye.R"), ("corners", "face"), ("lower", "jaw"), ("upper", "face")):
            v = d[name + "_v"]
            if name.startswith("eye"):  # an eyeball stays round
                c = (v.min(0) + v.max(0)) / 2
                v = (v - c) * [1.30, 1.20, 1.30] + grow_up(c)[0] + [0, 0.0012, 0]
            else:
                v = grow_up(v)
            o = add_mesh(name, v.astype(np.float32), d[name + "_f"], d[name + "_m"], d.get(name + "_uv"))
            g = o.vertex_groups.new(name=bone)
            g.add(list(range(len(v))), 1.0, "REPLACE")
            o.modifiers.new("rig", "ARMATURE").object = rig
            self.parts[name] = o

    # ---- posing: everything is given relative to the rest pose, in his own axes ----
    def turn(self, bone, x=0, y=0, z=0):
        """Degrees about his axes: x nods down, y tilts to his left, z turns to his left."""
        pb = self.rig.pose.bones[bone]
        r = pb.bone.matrix_local.to_3x3()
        pb.rotation_mode = "QUATERNION"
        want = Euler([math.radians(a) for a in (x, y, z)]).to_matrix()
        pb.rotation_quaternion = (r.inverted() @ want @ r).to_quaternion()

    def _skin(self, mode):
        self.rig.data.pose_position = mode
        bpy.context.view_layer.update()
        e = self.body.evaluated_get(bpy.context.evaluated_depsgraph_get())
        m = e.to_mesh()
        a = np.empty(len(m.vertices) * 3)
        m.vertices.foreach_get("co", a)
        e.to_mesh_clear()
        return a.reshape(-1, 3)

    def head(self, at):
        """Where the skin of his head really is (the rig pulls it along by more than the head bone): its rotation, and a standing place carried over."""
        a = self._skin("REST")
        k = (a[:, 1] < -0.070) & (a[:, 2] > 0.075) & (np.abs(a[:, 0]) < 0.030)
        a, b = a[k], self._skin("POSE")[k]
        ca, cb = a.mean(0), b.mean(0)
        u, _, v = np.linalg.svd((a - ca).T @ (b - cb))
        r = (u @ v).T
        return r, r @ (np.array(at) - ca) + cb

    def look(self, turn):
        """Gives his head this rotation in the room (3 x 3, from his standing pose), wherever his neck is."""
        pb = self.rig.pose.bones["head"]
        pb.rotation_mode = "QUATERNION"
        for _ in range(3):
            r = turn @ self.head((0, 0, 0))[0].T
            m = (Matrix(r.tolist()) @ pb.matrix.to_3x3()).to_4x4()
            m.translation = pb.matrix.translation
            pb.matrix = m
            bpy.context.view_layer.update()

    def shift(self, bone, x=0, y=0, z=0):
        pb = self.rig.pose.bones[bone]
        pb.location = pb.bone.matrix_local.to_3x3().inverted() @ Vector((x, y, z))

    def scale(self, bone, s):
        self.rig.pose.bones[bone].scale = s if hasattr(s, "__len__") else (s, s, s)

    def key(self, name, v):
        self.keys[name].value = v
