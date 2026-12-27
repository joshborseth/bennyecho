"""Blender 3.6: take the kitten character out of its file, as plain meshes and numbers that 4.5 can read.

blender36 -b -Y kitten36.blend -P extract.py -- OUT_DIR     writes kit.npz (body, eyes, teeth, claws, hair keys) and rig.blend
"""
import sys

import bpy
import numpy as np

out = sys.argv[-1]
D = bpy.data.objects
body, rig, lat = D["Kitten body"], D["kitten_rig_new"], D["lattice kitten head"]
for o in list(D):
    if o.name.startswith("WGT"):
        D.remove(o)
rig.animation_data_clear()
rig.data.pose_position = "REST"
if lat.data.shape_keys.animation_data:
    lat.data.shape_keys.animation_data_clear()
for k in lat.data.shape_keys.key_blocks:
    k.value = 0
dat = {}

# The artist's combing, on the rest pose.
for m in body.modifiers:
    m.show_viewport = m.type == "PARTICLE_SYSTEM"
bpy.context.view_layer.update()
e = body.evaluated_get(bpy.context.evaluated_depsgraph_get())
for ps in e.particle_systems:
    n = max(len(p.hair_keys) for p in ps.particles)
    dat["hair_" + ps.name] = np.array([[h.co for h in p.hair_keys] for p in ps.particles if len(p.hair_keys) == n], np.float32)


def solid(o, name):
    """An object as the modifiers leave it, in world space."""
    e = o.evaluated_get(bpy.context.evaluated_depsgraph_get())
    m = e.to_mesh()
    v = np.array([o.matrix_world @ x.co for x in m.vertices], np.float32)
    dat[name + "_v"] = v
    dat[name + "_f"] = np.concatenate([[len(p.vertices), *p.vertices] for p in m.polygons]).astype(np.int32)
    dat[name + "_m"] = np.array([p.material_index for p in m.polygons], np.int32)
    if m.uv_layers:
        dat[name + "_uv"] = np.array([u.uv for u in m.uv_layers.active.data], np.float32)
    print("PART", name, v.shape, v.min(0), v.max(0), [s.name for s in o.data.materials])


for o, name in ((D["Eye.L"], "eyeL"), (D["Eye.R"], "eyeR"), (D["eyecorners"], "corners"), (D["lower theeth"], "lower"), (D["upper theeth"], "upper"), (D["claws"], "claws")):
    if o.data.shape_keys:
        o.data.shape_keys.animation_data_clear()
        for k in o.data.shape_keys.key_blocks:
            k.value = 0
    for m in o.modifiers:
        if m.type == "SUBSURF":
            m.levels = 1
    solid(o, name)

me = body.data
W = body.matrix_world
keys = me.shape_keys.key_blocks
BAKE = ("neweyes2", "new ears", "desymmetry", "fix celo")
if me.shape_keys.animation_data:
    me.shape_keys.animation_data_clear()
for m in body.modifiers:  # the head lattice is part of his looks: the eyes were made to fit it
    m.show_viewport = m.type == "LATTICE"
for k in keys:
    k.value = k.value if k.name in BAKE else 0


def now():
    bpy.context.view_layer.update()
    m = body.evaluated_get(bpy.context.evaluated_depsgraph_get()).data
    return np.array([W @ v.co for v in m.vertices], np.float32)


dat["body_v"] = base = now()
for k in keys[1:]:
    if k.name in BAKE or k.name.startswith("new"):
        continue
    k.mute, k.slider_max, k.value = False, 1, 1
    dat["key_" + k.name] = now() - base
    k.value = 0
now = base
dat["body_f"] = np.concatenate([[len(p.vertices), *p.vertices] for p in me.polygons]).astype(np.int32)
dat["body_m"] = np.array([p.material_index for p in me.polygons], np.int32)
dat["body_uv"] = np.array([u.uv for u in me.uv_layers.active.data], np.float32)
w = np.zeros((len(me.vertices), len(body.vertex_groups)), np.float32)
for v in me.vertices:
    for g in v.groups:
        if g.group < w.shape[1]:  # the file has stale weights that point past the list, 4.5 crashes on them
            w[v.index, g.group] = g.weight
dat["body_w"], dat["body_groups"] = w, np.array([g.name for g in body.vertex_groups])
L = np.array([lat.matrix_world @ p.co for p in lat.data.points], np.float32)
print("LATTICE", L.min(0), L.max(0), "BODY", now.min(0), now.max(0), "MODS", [(m.name, getattr(m, "factor", None), getattr(m, "iterations", None)) for m in body.modifiers])
np.savez_compressed(out + "/kit.npz", **dat)
rig.data.pose_position = "POSE"
for pb in rig.pose.bones:
    pb.custom_shape = None
    pb.matrix_basis.identity()
bpy.data.libraries.write(out + "/rig.blend", {rig}, fake_user=True)
