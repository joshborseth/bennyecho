"""Blender 4.5: puts skin, coat, eyes and light together and renders Benny with a transparent background.

blender -b -Y -P shoot.py -- BUILD_DIR OUT_PREFIX [--scale 50] [--samples 64] [--crop x0 y0 x1 y1] [--device GPU] [--threads 14]
"""
import argparse
import os
import sys
import time

import bpy
import numpy as np
from mathutils import Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import cat
import pose
from marks import FRONT_CAM

a = argparse.ArgumentParser()
a.add_argument("build"), a.add_argument("out")
a.add_argument("--scale", type=int, default=50)
a.add_argument("--samples", type=int, default=64)
a.add_argument("--views", default="wide", help="comma separated: wide (the whole screen), cat (his part of it), face (close-up), front (as face-front.jpg saw him)")
a.add_argument("--device", default="GPU")
a.add_argument("--threads", type=int, default=0)
a = a.parse_args(sys.argv[sys.argv.index("--") + 1 :])

bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
c = cat.Cat(a.build + "/kit.npz", a.build + "/rig.blend")
S, G = np.load(a.build + "/skin.npz"), dict(np.load(a.build + "/groom.npz"))
quads = S["q"]


# ---------------------------------------------------------------- materials
class Nodes:
    def __init__(self, name):
        self.m = bpy.data.materials.new(name)
        self.m.use_nodes = True
        self.t = self.m.node_tree
        self.t.nodes.clear()
        self.out = self.add("OutputMaterial")

    def add(self, kind, **kw):
        n = self.t.nodes.new("ShaderNode" + kind)
        for k, v in kw.items():
            setattr(n, k, v)
        return n

    def link(self, a, b):
        self.t.links.new(a, b)

    def math(self, op, a, b=None, clamp=False):
        n = self.add("Math", operation=op, use_clamp=clamp)
        for i, v in enumerate((a, b)):
            if v is None:
                continue
            if isinstance(v, (int, float)):
                n.inputs[i].default_value = v
            else:
                self.link(v, n.inputs[i])
        return n.outputs[0]

    def ramp(self, fac, stops, interp="LINEAR"):
        n = self.add("ValToRGB")
        n.color_ramp.interpolation = interp
        e = n.color_ramp.elements
        while len(e) < len(stops):
            e.new(0.5)
        for el, (p, col) in zip(e, stops):
            el.position, el.color = p, (*col, 1)
        self.link(fac, n.inputs[0])
        return n.outputs[0]


def fur_material():
    n = Nodes("fur")
    h = n.add("BsdfHairPrincipled", model="CHIANG", parametrization="COLOR")
    at = n.add("Attribute", attribute_name="col")
    n.link(at.outputs["Color"], h.inputs["Color"])
    h.inputs["Roughness"].default_value = 0.42
    h.inputs["Radial Roughness"].default_value = 0.55
    h.inputs["Coat"].default_value = 0.0
    h.inputs["Random Roughness"].default_value = 0.2
    # Dark hair shines less here than real hair does: lamps this close would turn his black crown grey.
    grey = n.add("RGBToBW")
    n.link(at.outputs["Color"], grey.inputs[0])
    n.link(n.math("ADD", 1.22, n.math("MULTIPLY", n.math("MULTIPLY", grey.outputs[0], 3.0, clamp=True), 0.16)), h.inputs["IOR"])
    n.link(h.outputs[0], n.out.inputs["Surface"])
    return n.m


def skin_material():
    n = Nodes("skin")
    p = n.add("BsdfPrincipled")
    at = n.add("Attribute", attribute_name="tint")
    n.link(at.outputs["Color"], p.inputs["Base Color"])
    nose = at.outputs["Alpha"]
    n.link(n.math("SUBTRACT", 0.65, n.math("MULTIPLY", nose, 0.12)), p.inputs["Roughness"])
    n.link(n.math("ADD", 0.02, n.math("MULTIPLY", nose, 0.10)), p.inputs["Specular IOR Level"])
    tc = n.add("TexCoord")
    v = n.add("TexVoronoi")
    v.inputs["Scale"].default_value = 2600
    n.link(tc.outputs["Object"], v.inputs["Vector"])
    b = n.add("Bump")
    b.inputs["Distance"].default_value = 0.00012
    n.link(n.math("MULTIPLY", nose, 0.55), b.inputs["Strength"])
    n.link(v.outputs["Distance"], b.inputs["Height"])
    n.link(b.outputs[0], p.inputs["Normal"])
    n.link(p.outputs[0], n.out.inputs["Surface"])
    return n.m


def plain(name, col, rough=0.5, coat=0.0):
    n = Nodes(name)
    p = n.add("BsdfPrincipled")
    p.inputs["Base Color"].default_value = (*col, 1)
    p.inputs["Roughness"].default_value = rough
    p.inputs["Coat Weight"].default_value = coat
    p.inputs["Specular IOR Level"].default_value = 0.5 if coat else 0.08
    n.link(p.outputs[0], n.out.inputs["Surface"])
    return n.m


def cornea():
    """Clear, with the reflection of the key light worked out directly: tracing it through fur would sparkle from frame to frame."""
    n = Nodes("cornea")
    t, add = n.add("BsdfTransparent"), n.add("AddShader")
    e = n.add("Emission")
    e.inputs["Color"].default_value = (1.0, 0.97, 0.92, 1)
    geo = n.add("NewGeometry")
    total = None
    # The key light as a small soft window: how far the reflection is from its middle, sideways and upwards.
    far = None
    for axis, size in (("x", 0.050), ("y", 0.066)):
        d = n.add("VectorMath", operation="DOT_PRODUCT")
        n.link(geo.outputs["Normal"], d.inputs[0])
        WINDOW[axis] = d
        m = n.math("DIVIDE", n.math("ABSOLUTE", d.outputs["Value"]), size)
        far = m if far is None else n.math("POWER", n.math("ADD", n.math("POWER", far, 4.0), n.math("POWER", m, 4.0)), 0.25)
    total = n.math("MULTIPLY", n.math("MULTIPLY", n.math("SUBTRACT", 1.0, far), 2.2, clamp=True), 0.42)
    n.link(total, e.inputs["Strength"])
    n.link(t.outputs[0], add.inputs[0])
    n.link(e.outputs[0], add.inputs[1])
    n.link(add.outputs[0], n.out.inputs["Surface"])
    return n.m


WINDOW = {}
PUPIL = {}


def iris(pupil=0.60):
    """Blue-grey iris: deep blue at the rim, paler and a little green towards the pupil, fine fibres."""
    n = Nodes("iris")
    at = n.add("Attribute", attribute_name="eye")  # where on the eye: x, up, 0..1 at the rim
    s = n.add("SeparateXYZ")
    n.link(at.outputs["Vector"], s.inputs[0])
    r = n.math("SQRT", n.math("ADD", n.math("POWER", s.outputs[0], 2), n.math("POWER", s.outputs[1], 2)))
    ang = n.math("ARCTAN2", s.outputs[1], s.outputs[0])
    comb = n.add("CombineXYZ")  # on a circle, so the fibres have no seam
    n.link(n.math("MULTIPLY", n.math("COSINE", ang), 9.0), comb.inputs[0])
    n.link(n.math("MULTIPLY", n.math("SINE", ang), 9.0), comb.inputs[1])
    n.link(n.math("MULTIPLY", r, 1.6), comb.inputs[2])
    nz = n.add("TexNoise")
    nz.inputs["Scale"].default_value = 2.2
    nz.inputs["Detail"].default_value = 6
    nz.inputs["Roughness"].default_value = 0.65
    n.link(comb.outputs[0], nz.inputs["Vector"])
    wob = n.math("ADD", r, n.math("MULTIPLY", n.math("SUBTRACT", nz.outputs["Fac"], 0.5), 0.16))
    col = n.ramp(wob, [(0.0, (0.013, 0.016, 0.019)), (0.60, (0.017, 0.023, 0.030)), (0.86, (0.010, 0.015, 0.021)), (1.0, (0.005, 0.008, 0.012))])
    hsv = n.add("HueSaturation")
    n.link(col, hsv.inputs["Color"])
    fibre = n.math("ADD", n.math("MULTIPLY", n.math("SUBTRACT", nz.outputs["Fac"], 0.5), 2.6), 1.0)
    # The upper lid shades the top of the eye.
    shade = n.math("SUBTRACT", 0.92, n.math("MULTIPLY", s.outputs[1], 0.45))
    n.link(n.math("MULTIPLY", fibre, shade), hsv.inputs["Value"])
    hsv.inputs["Saturation"].default_value = 0.85
    # Slit that opens to a circle: x radius follows the pupil, y stays tall.
    pw = n.add("Value")
    pw.outputs[0].default_value = pupil
    PUPIL["w"] = pw
    ex = n.math("DIVIDE", s.outputs[0], pw.outputs[0])
    ey = n.math("DIVIDE", s.outputs[1], n.math("ADD", n.math("MULTIPLY", pw.outputs[0], 0.62), 0.27))
    er = n.math("SQRT", n.math("ADD", n.math("POWER", ex, 2), n.math("POWER", ey, 2)))
    hole = n.math("SMOOTHSTEP" if False else "MULTIPLY", n.math("SUBTRACT", er, 0.93), 6.0, clamp=True)
    mixc = n.add("MixRGB")
    mixc.inputs[1].default_value = (0.0015, 0.0015, 0.002, 1)
    n.link(hole, mixc.inputs[0])
    n.link(hsv.outputs[0], mixc.inputs[2])
    p = n.add("BsdfPrincipled")
    p.inputs["Roughness"].default_value = 0.55
    p.inputs["Specular IOR Level"].default_value = 0.1
    n.link(mixc.outputs[0], p.inputs["Base Color"])
    n.link(mixc.outputs[0], p.inputs["Emission Color"])
    p.inputs["Emission Strength"].default_value = 0.15  # light gathered by the cornea, which we do not trace
    n.link(p.outputs[0], n.out.inputs["Surface"])
    return n.m


fur, hide = fur_material(), skin_material()
eye_mats = [plain("eyeball", (0.010, 0.007, 0.006), 0.35), CLEAR := cornea(), iris(), CLEAR, None]
gone = Nodes("gone")
gone.link(gone.add("BsdfTransparent").outputs[0], gone.out.inputs["Surface"])
eye_mats[4] = gone.m
for k in ("eyeL", "eyeR"):
    o = c.parts[k]
    v = np.empty(len(o.data.vertices) * 3, np.float32)
    o.data.vertices.foreach_get("co", v)
    v = v.reshape(-1, 3)
    m = (v.min(0) + v.max(0)) / 2
    at = o.data.attributes.new("eye", "FLOAT_VECTOR", "POINT")
    at.data.foreach_set("vector", (np.stack([v[:, 0] - m[0], v[:, 2] - m[2], v[:, 1] * 0], 1) / (0.00520 * 1.30)).astype(np.float32).ravel())
    # The iris is a shallow bowl, not a flat disc.
    rr = np.hypot(v[:, 0] - m[0], v[:, 2] - m[2])
    im = np.zeros(len(v), bool)
    for f in o.data.polygons:
        if f.material_index == 2:
            im[list(f.vertices)] = True
    v[:, 1] += np.where(im, 0.0009 * np.clip(1 - (rr / 0.0068) ** 2, 0, 1), 0)
    o.data.vertices.foreach_set("co", v.ravel())
    for mt in eye_mats:
        o.data.materials.append(mt)
for k, col in (("lower", (0.75, 0.70, 0.6)), ("upper", (0.75, 0.70, 0.6))):
    for _ in range(3):
        c.parts[k].data.materials.append(plain(k, col, 0.3, 0.5))
c.parts["corners"].data.materials.append(plain("corner", (0.05, 0.025, 0.02), 0.3, 0.6))

# ---------------------------------------------------------------- skin and coat, set anew for every frame
show = bpy.data.meshes.new("skin")
F = quads[S["m"] == 0]
show.from_pydata(S["pose"].tolist(), [], F.tolist())
show.polygons.foreach_set("use_smooth", np.ones(len(F), bool))
tint = show.color_attributes.new("tint", "FLOAT_COLOR", "POINT")
tint.data.foreach_set("color", G["skin"].ravel())
show.materials.append(hide)
sc.collection.objects.link(bpy.data.objects.new("skin", show))
c.body.hide_render = True

coats = {}
for name in ("short", "body", "ears", "white"):
    if name + "_loc" not in G:
        continue
    loc = G[name + "_loc"]
    n, K = loc.shape[:2]
    hc = bpy.data.hair_curves.new(name)
    hc.add_curves([K] * n)
    t = np.linspace(0, 1, K, dtype=np.float32)
    taper = np.interp(t, [0, 0.1, 0.6, 1], [0.85, 1, 0.8, 0.22] if name != "white" else [1, 0.95, 0.6, 0.08]).astype(np.float32)
    rad = (G[name + "_rad"][:, None] * taper[None]).ravel().astype(np.float32)
    r = hc.attributes.get("radius") or hc.attributes.new("radius", "FLOAT", "POINT")
    r.data.foreach_set("value", rad)
    col = np.ones((n * K, 4), np.float32)
    col[:, :3] = G[name + "_col"].reshape(-1, 3)
    hc.attributes.new("col", "FLOAT_COLOR", "POINT").data.foreach_set("color", col.ravel())
    hc.materials.append(fur)
    sc.collection.objects.link(bpy.data.objects.new(name, hc))
    coats[name] = (hc, G[name + "_quad"], G[name + "_uv"], loc)


def unit(x):
    return x / (np.linalg.norm(x, axis=-1, keepdims=True) + 1e-12)


def frame(V, N, quad, uv):
    p, q, r, s = (V[quads[quad, i]] for i in range(4))
    u, v = uv[:, :1], uv[:, 1:]
    o = (p * (1 - u) + q * u) * (1 - v) + (s * (1 - u) + r * u) * v
    na, nb, nn, nd = (N[quads[quad, i]] for i in range(4))
    n = unit((na * (1 - u) + nb * u) * (1 - v) + (nd * (1 - u) + nn * u) * v)
    e = q - p + r - s
    e = unit(e - n * np.sum(e * n, 1, keepdims=True))
    return o, np.stack([e, np.cross(n, e), n], 2)


def dress():
    """Moves skin and hair to wherever the rig is now."""
    bpy.context.view_layer.update()
    m = c.body.evaluated_get(bpy.context.evaluated_depsgraph_get()).data
    V, N = np.empty(len(m.vertices) * 3, np.float32), np.empty(len(m.vertices) * 3, np.float32)
    m.vertices.foreach_get("co", V)
    m.vertices.foreach_get("normal", N)
    V, N = V.reshape(-1, 3), N.reshape(-1, 3)
    show.vertices.foreach_set("co", V.ravel())
    show.update()
    for hc, quad, uv, loc in coats.values():
        o, f = frame(V, N, quad, uv)
        p = np.einsum("nij,nkj->nki", f, loc) + o[:, None]
        hc.attributes["position"].data.foreach_set("vector", p.astype(np.float32).ravel())
        hc.update_tag()


# ---------------------------------------------------------------- light and camera
pose.rest(c)
bpy.context.view_layer.update()
cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
sc.collection.objects.link(cam)
sc.camera = cam
pose.camera(c, cam)
bpy.context.view_layer.update()
M = cam.matrix_world.to_3x3()
aim = Vector(np.array(c.rig.pose.bones["eye.L"].head)) + M @ Vector((0.012, -0.03, -0.03))


def lamp(name, right, up, back, size, power, col, shine=False):
    """Placed in the camera's own directions, around his chest."""
    l = bpy.data.lights.new(name, "AREA")
    l.shape, l.size, l.energy, l.color = "DISK", size, power, col
    o = bpy.data.objects.new(name, l)
    o.visible_glossy = name == "key" or shine
    if shine:  # only a sparkle in his eyes
        o.visible_diffuse = o.visible_transmission = False
    sc.collection.objects.link(o)
    o.location = aim + M @ Vector((right, up, back))
    o.rotation_euler = (aim - o.location).to_track_quat("-Z", "Y").to_euler()


lamp("key", -0.40, 0.42, 0.50, 0.30, 3.9, (1.0, 0.94, 0.85))
lamp("fill", 0.50, 0.10, 0.60, 0.60, 0.70, (1.0, 0.93, 0.88))
lamp("rim", 0.58, 0.34, -0.48, 0.30, 2.8, (1.0, 0.94, 0.86))
lamp("rim2", -0.50, 0.18, -0.50, 0.26, 0.8, (1.0, 0.93, 0.90))
lamp("bounce", -0.10, -0.50, 0.30, 0.50, 0.28, (1.0, 0.72, 0.52))
to = Vector((-0.20, 0.17, 1)).normalized()  # which way the cornea must face to show the light to the camera
over = Vector((0.12, 1, 0))  # a window a little out of true
over = (over - to * over.dot(to)).normalized()
WINDOW["x"].inputs[1].default_value = (M @ over.cross(to))[:]
WINDOW["y"].inputs[1].default_value = (M @ over)[:]
# What he lies on: hides what sinks below it, invisible itself.
bpy.ops.mesh.primitive_plane_add(size=1.2, location=(0, 0, pose.FLOOR))
bpy.context.object.is_holdout = True
bpy.context.object.visible_shadow = bpy.context.object.visible_diffuse = bpy.context.object.visible_transmission = False
w = bpy.data.worlds.new("w")
sc.world = w
w.use_nodes = True
w.node_tree.nodes["Background"].inputs[0].default_value = (0.57, 0.54, 0.54, 1)
w.node_tree.nodes["Background"].inputs[1].default_value = 0.16

# ---------------------------------------------------------------- render
r = sc.render
r.engine = "CYCLES"
cy = sc.cycles
if a.device == "GPU":
    pr = bpy.context.preferences.addons["cycles"].preferences
    for kind in ("METAL", "OPTIX", "CUDA"):
        try:
            pr.compute_device_type = kind
        except TypeError:
            continue
        pr.get_devices()
        if any(d.type == kind for d in pr.devices):
            for d in pr.devices:
                d.use = d.type == kind
            cy.device = "GPU"
            print("DEVICE", kind)
            break
if a.threads:
    r.threads_mode, r.threads = "FIXED", a.threads
cy.samples = a.samples
cy.use_adaptive_sampling, cy.adaptive_threshold = True, 0.03
cy.use_denoising, cy.denoiser = True, "OPENIMAGEDENOISE"
cy.denoising_input_passes, cy.denoising_prefilter = "RGB_ALBEDO_NORMAL", "ACCURATE"
cy.max_bounces, cy.transmission_bounces, cy.glossy_bounces, cy.diffuse_bounces, cy.transparent_max_bounces = 12, 10, 6, 3, 12
cy.sample_clamp_indirect = 4
cy.seed = 1
sc.cycles_curves.shape = "RIBBONS"
sc.cycles_curves.subdivisions = 2
r.film_transparent = True
r.use_persistent_data = True
VIEWS = dict(wide=(1, None), cat=(1, (560, 0, 1280, 800)), face=(1.6, (590, 50, 1070, 530)))
r.filter_size = 1.5
sc.view_settings.view_transform = "Filmic"
sc.view_settings.look = "Medium High Contrast"
sc.view_settings.exposure = 1.3
r.image_settings.file_format, r.image_settings.color_mode = "PNG", "RGBA"

t = time.time()
dress()
print("DRESS", round(time.time() - t, 2))
for view in a.views.split(","):
    if view == "front":
        r.resolution_x, r.resolution_y, r.resolution_percentage, r.use_border = 600, 680, 100, False
        pose.camera(c, cam, FRONT_CAM, 0.48, (FRONT_CAM[3] * 0.48, FRONT_CAM[4] * 0.48), (600, 680))
        r.filepath = f"{a.out}-front.png"
        bpy.ops.render.render(write_still=True)
        continue
    zoom, crop = VIEWS[view]
    r.resolution_x, r.resolution_y, r.resolution_percentage = int(1280 * zoom), int(800 * zoom), 100 if view == "face" else a.scale
    r.use_border = r.use_crop_to_border = crop is not None
    if crop:
        x0, y0, x1, y1 = crop
        r.border_min_x, r.border_max_x, r.border_min_y, r.border_max_y = x0 / 1280, x1 / 1280, 1 - y1 / 800, 1 - y0 / 800
    r.filepath = f"{a.out}-{view}.png"
    t = time.time()
    bpy.ops.render.render(write_still=True)
    print("TIME", view, round(time.time() - t, 1), flush=True)
