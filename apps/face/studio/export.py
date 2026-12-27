"""Blender 4.5: writes skin.npz, the finely divided skin in kitten space, in Benny's standing pose and in the rest pose, for groom.py.

blender -b -Y -P export.py -- BUILD_DIR
"""
import os
import sys

import bpy
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import cat
import pose

build = sys.argv[-1]
bpy.ops.wm.read_factory_settings(use_empty=True)
c = cat.Cat(build + "/kit.npz", build + "/rig.blend")
me = c.body.data
a = me.attributes.new("kit", "FLOAT_VECTOR", "POINT")
a.data.foreach_set("vector", c.d["body_v"].astype(np.float32).ravel())
names = list(c.d["body_groups"])
keep = ["densitycorr", "clump", "length", "jaw", "hand.L", "hand.R", "forearm.L", "forearm.R"]
for g in keep:
    a = me.attributes.new("w_" + g, "FLOAT", "POINT")
    a.data.foreach_set("value", c.d["body_w"][:, names.index(g)].astype(np.float32))


def skin(quads=False):
    e = c.body.evaluated_get(bpy.context.evaluated_depsgraph_get())
    m = e.data
    v = np.empty(len(m.vertices) * 3, np.float32)
    n = v.copy()
    m.vertices.foreach_get("co", v)
    m.vertices.foreach_get("normal", n)
    out = dict(v=v.reshape(-1, 3), n=n.reshape(-1, 3))
    if quads:
        q = np.empty(len(m.loops), np.int32)
        m.loops.foreach_get("vertex_index", q)
        out["q"] = q.reshape(-1, 4)
        k = v.copy()
        m.attributes["kit"].data.foreach_get("vector", k)
        out["kit"] = k.reshape(-1, 3)
        mi = np.empty(len(m.polygons), np.int32)
        m.polygons.foreach_get("material_index", mi)
        out["m"] = mi
        for g in keep:
            w = np.empty(len(m.vertices), np.float32)
            m.attributes["w_" + g].data.foreach_get("value", w)
            out["w_" + g] = w
    return out


c.rig.data.pose_position = "REST"  # with the rig off: its constraints nudge him even in the neutral pose
bpy.context.view_layer.update()
s = skin(True)
c.rig.data.pose_position = "POSE"
pose.rest(c)
bpy.context.view_layer.update()
p = skin()
cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
bpy.context.scene.collection.objects.link(cam)
pose.camera(c, cam)
bpy.context.view_layer.update()
eyes = dict(eyeballs=np.concatenate([[v.co[:] for v in c.parts[k].data.vertices] for k in ("eyeL", "eyeR")]).astype(np.float32))
for k in ("L", "R"):
    pb = c.rig.pose.bones["eye." + k]
    eyes["eye" + k] = np.array(pb.head)
np.savez(build + "/skin.npz", rest=s["v"], rest_n=s["n"], q=s["q"], kit=s["kit"], m=s["m"], pose=p["v"], pose_n=p["n"], cam=np.array(cam.matrix_world), lens=cam.data.lens, shift=(cam.data.shift_x, cam.data.shift_y), **eyes, **{k: v for k, v in s.items() if k.startswith("w_")})
print("SKIN", s["v"].shape, s["q"].shape)
