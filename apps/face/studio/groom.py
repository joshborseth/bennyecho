"""Grows Benny's coat on the rest pose, hair by hair, and ties every hair to the skin. No Blender needed (numpy, scipy, pillow).

python groom.py BUILD_DIR REF_DIR CLEAN_DIR [--n 400000]
Reads skin.npz and kit.npz, writes groom.npz: for each hair the skin quad it stands on, its points in that quad's own frame, radii and colours.
"""
import argparse
import time

import numpy as np
from scipy.spatial import cKDTree

from paint import FRONT_GAIN, INK, SILVER, SKIN, WHITE, Paint, mix, noise, smooth, srgb


FLOOR = -0.040  # as in pose.py: what he lies on


def unit(a):
    return a / (np.linalg.norm(a, axis=-1, keepdims=True) + 1e-12)


def ball(p, c, r0, r1):
    return smooth(r1, r0, np.linalg.norm(p - np.array(c), axis=1))


class Skin:
    def __init__(self, build):
        s = self.s = dict(np.load(build + "/skin.npz"))
        d = np.load(build + "/kit.npz")
        self.q, self.R, self.P, self.RN, self.N = s["q"], s["rest"], s["pose"], s["rest_n"], s["pose_n"]
        # The artist's combing, carried from the kitten to every point of Benny's skin.
        h = d["hair_hair"]
        g = unit(h[:, 3] - h[:, 0])
        K = s["kit"]
        kn = self.normals(K)
        _, at = cKDTree(K).query(h[:, 0], workers=-1)
        gn = kn[at]
        dist, idx = cKDTree(h[:, 0]).query(K, k=12, workers=-1)
        w = np.exp(-((dist / 0.0045) ** 2)) * np.clip(np.sum(gn[idx] * kn[:, None], 2), 0.02, 1) ** 2 + 1e-9
        comb = np.sum(g[idx] * w[..., None], 1) / w.sum(1, keepdims=True)
        comb = unit(comb - kn * np.sum(comb * kn, 1, keepdims=True))
        self.tree_kit = cKDTree(K)
        self.comb_rest = self.carry(K, kn, self.R, self.RN, comb)
        # Cheek hair sweeps back and down into the ruff.
        x, y, z = self.R.T
        s = np.sign(x)
        w = smooth(0.016, 0.027, np.abs(x)) * smooth(0.113, 0.100, z) * smooth(-0.112, -0.094, y) * smooth(-0.045, -0.06, y)
        way = np.stack([s * 0.30, np.full_like(s, 0.80), np.full_like(s, -0.42)], 1)
        c = self.comb_rest * (1 - w)[:, None] + way * w[:, None]
        self.comb_rest = unit(c - self.RN * np.sum(c * self.RN, 1, keepdims=True))
        # The short fur of his ears points to their tips.
        e = Paint.ear(self.R)[:, None]
        c = self.comb_rest * (1 - e) + np.stack([s * 0.29, np.full_like(s, -0.31), np.full_like(s, 0.90)], 1) * e
        self.comb_rest = unit(c - self.RN * np.sum(c * self.RN, 1, keepdims=True))
        self.comb = self.carry(self.R, self.RN, self.P, self.N, self.comb_rest)
        self.tree = cKDTree(self.P)

    def normals(self, V):
        q = self.q
        f = np.cross(V[q[:, 2]] - V[q[:, 0]], V[q[:, 3]] - V[q[:, 1]])
        n = np.zeros_like(V)
        for i in range(4):
            np.add.at(n, q[:, i], f)
        return unit(n)

    def carry(self, A, An, B, Bn, vec):
        """Directions on surface A to the same directions on surface B."""
        q = self.q
        ea, eb = np.zeros_like(A), np.zeros_like(B)
        for i in range(4):
            j = q[:, (i + 1) % 4]
            sgn = 1 if i == 0 else (-1 if i == 2 else 0)
            if sgn:
                np.add.at(ea, q[:, i], sgn * (A[j] - A[q[:, i]]))
                np.add.at(eb, q[:, i], sgn * (B[j] - B[q[:, i]]))
        def frame(e, n):
            t = unit(e - n * np.sum(e * n, 1, keepdims=True))
            return t, np.cross(n, t), n
        fa, fb = frame(ea, An), frame(eb, Bn)
        return sum(b * np.sum(vec * a, 1, keepdims=True) for a, b in zip(fa, fb))

    def basis(self):
        """At every vertex, the rotation from the standing pose to the lying one."""
        if not hasattr(self, "_basis"):
            e = [np.zeros_like(self.R) + np.eye(3)[i] for i in range(3)]
            self._basis = np.stack([self.carry(self.R, self.RN, self.P, self.N, x) for x in e], 2)
        return self._basis

    def at(self, quad, uv, V):
        a, b, c, d = (V[self.q[quad, i]] for i in range(4))
        u, v = uv[:, :1], uv[:, 1:]
        if V.ndim == 1:
            u, v = u[:, 0], v[:, 0]
        return (a * (1 - u) + b * u) * (1 - v) + (d * (1 - u) + c * u) * v


def regions(p, n):
    """Length, lift, thickness of the layer, gravity, lock size and curl by place on his body, in the standing pose."""
    x, y, z = p.T
    ax = np.abs(x)
    nose = np.linalg.norm(p - [0, -0.124, 0.082], axis=1)
    head = smooth(-0.050, -0.068, y) * smooth(0.056, 0.070, z)
    ear = Paint.ear(p)
    jowl = smooth(0.016, 0.031, ax) * smooth(0.110, 0.088, z) * smooth(-0.110, -0.084, y)
    eye = np.linalg.norm((np.stack([ax, y, z], 1) - [0.0147, -0.108, 0.0958]) / [1.15, 1, 1], axis=1)
    nape = smooth(0.02, -0.03, y) * smooth(0.1, 0.8, n[:, 2]) * (1 - head)
    throat = smooth(0.0730, 0.0680, z) * smooth(-0.124, -0.112, y)
    crown = smooth(0.108, 0.116, z) * smooth(-0.106, -0.096, y) * smooth(0.027, 0.017, ax)
    paw = smooth(-0.022, -0.032, z)
    leg = np.maximum(smooth(0.030, 0.014, z), smooth(0.050, 0.034, z) * smooth(0.012, 0.020, ax) * smooth(0.01, -0.01, y)) * (1 - paw)
    tail = smooth(0.150, 0.170, y) * smooth(0.055, 0.075, z)
    chest = smooth(0.03, -0.035, y) * smooth(0.012, 0.036, z)
    f = dict(length=np.interp(nose, [0, 0.007, 0.018, 0.034, 0.05, 0.066], [0.0015, 0.0019, 0.0031, 0.0042, 0.0072, 0.014]), lift=np.interp(nose, [0.012, 0.03], [0.16, 0.40]), layer=0.0010, fall=0.12, lock=0.0020, curl=0.02)
    f = {k: np.broadcast_to(np.float32(v), len(p)).copy() for k, v in f.items()}

    def to(w, **v):
        for k, t in v.items():
            f[k] += (t - f[k]) * w

    body = dict(length=0.050, lift=0.42, layer=0.022, fall=0.7, lock=0.0130, curl=0.06)
    ruff = dict(length=0.100, lift=0.56, layer=0.042, fall=0.85, lock=0.0150, curl=0.050)
    to(smooth(-0.084, -0.066, y) * smooth(0.102, 0.090, z), length=0.034, lift=0.24, layer=0.014, fall=0.7, lock=0.0080, curl=0.06)
    to(jowl, length=0.048, lift=0.36, layer=0.020, fall=0.50, lock=0.0085, curl=0.05)
    to(throat, length=0.046, lift=0.20, layer=0.006, fall=0.25, lock=0.0120, curl=0.05)
    to(crown, length=np.interp(ax, [0.008, 0.016], [0.0072, 0.0040]), lift=0.84, layer=0.0030, fall=0.05, lock=0.0017, curl=0.0)
    to(smooth(0.114, 0.119, z) * smooth(0.014, 0.018, ax), length=0.0036, lift=0.14, layer=0.0006)  # where the ears start
    to(smooth(0.024, 0.031, ax) * smooth(0.093, 0.103, z) * smooth(-0.093, -0.085, y), length=0.012, lift=0.20, layer=0.002)

    f["lift"] *= 0.35 + 0.65 * smooth(0.0075, 0.012, eye)
    b = 1 - head
    to(b, **body)
    to(b * smooth(0.055, 0.030, z), length=0.018, lift=0.28, layer=0.008, lock=0.0080)
    to(b * chest, **ruff)
    to(nape, length=0.052, lift=0.50, layer=0.027, fall=0.80, lock=0.0130, curl=0.05)
    low = b * chest * smooth(0.058, 0.030, z)
    to(low, length=0.030, lift=0.34, layer=0.010)
    shoulder = b * smooth(0.022, 0.033, ax) * smooth(0.092, 0.070, z) * smooth(0.02, 0.0, y)
    to(shoulder, length=0.020, lift=0.28, layer=0.005, fall=0.6, lock=0.0070)
    to(leg, length=0.0140, lift=0.30, layer=0.0040, fall=0.5, lock=0.005, curl=0.05)
    to(paw, length=0.0040, lift=0.10, layer=0.0010, fall=0.1, lock=0.0015, curl=0.02)
    to(tail, length=0.045, lift=0.5, layer=0.012, fall=0.5, lock=0.007, curl=0.08)
    to(ear, length=0.0018, lift=0.05, layer=0.0002, fall=0.0, lock=0.0015, curl=0.0)
    f["fall"] += (1.3 - f["fall"]) * jowl * (x < 0)  # his far cheek: nothing may stick out past his chin
    f["length"] *= 1 - 0.35 * jowl * (x < 0)
    f["head"], f["ear"], f["ruff"], f["jowl"], f["paw"], f["nape"], f["crown"], f["throat"], f["limb"] = head, ear, b * chest * (1 - shoulder), jowl, paw, nape, crown, throat * head, np.maximum(leg, 0.8 * shoulder)
    return f


def drape(root, start, f, tree, V, N, K, rng):
    """Lets each hair leave the skin, bend down under its weight and rest on whatever is below it."""
    n = len(root)
    pts = np.empty((n, K, 3), np.float32)
    pts[:, 0] = p = root
    d = start
    step = (f["length"] / (K - 1))[:, None]
    layer = f["layer"] * rng.random(n) ** 0.8
    for i in range(1, K):
        t = i / (K - 1)
        d = unit(d + np.array([0, 0, -1.0]) * (f["fall"] * 1.6 / (K - 1) * (0.4 + t))[:, None])
        p = p + d * step
        dist, j = tree.query(p, workers=-1)
        s = np.sum((p - V[j]) * N[j], 1) + 9 * (f["ear"] > 0.5)  # an ear is so thin that its other side is as near
        push = np.clip(layer * smooth(0, 0.55, t) + 0.0002 - s, 0, None) * (dist < 0.03)
        p = p + N[j] * push[:, None]
        p[:, 2] = np.maximum(p[:, 2], FLOOR + 0.0004)
        d = unit(d + (p - pts[:, i - 1] - d * step) / step * 0.6)
        pts[:, i] = p
    return pts


def clump(pts, root, length, size, strength, rng, power=1.3, swirl=None):
    """Hairs lean towards the nearest leader, more so at the tip: that makes locks. The curl belongs to the lock."""
    n, K, _ = pts.shape
    want = rng.random(n) < np.clip(0.35 * _leader_rate(root, size), 0, 1)
    lead = np.nonzero(want)[0] if want.any() else np.arange(0, n, 7)
    _, k = cKDTree(root[lead]).query(root, workers=-1)
    k = lead[k]
    t = np.linspace(0, 1, K)
    at = np.clip(t[None] * np.minimum(1.0, length / length[k])[:, None], 0, 1) * (K - 1)
    i0 = np.minimum(at.astype(int), K - 2)
    a = (at - i0)[..., None]
    g = pts[k[:, None], i0] * (1 - a) + pts[k[:, None], i0 + 1] * a
    pull = (strength[:, None] * t[None] ** power)[..., None]
    out = pts + (g - pts) * pull
    if swirl is not None:
        ph = noise(root[k] * 3.0, 90, 41) * 40
        ph2 = noise(root[k] * 3.0, 90, 43) * 40
        axis = unit(np.stack([noise(root[k], 300, s) - 0.5 for s in (44, 45, 46)], 1))
        amp = (swirl * length)[:, None] * t[None] ** 1.3
        wave = np.sin(t[None] * 7.0 + ph[:, None]) - np.sin(ph[:, None])
        wave2 = np.sin(t[None] * 12.0 + ph2[:, None]) - np.sin(ph2[:, None])
        out = out + axis[:, None] * (amp * wave)[..., None] + np.cross(axis, unit(pts[:, -1] - pts[:, 0]))[:, None] * (amp * 0.6 * wave2)[..., None]
    return out.astype(np.float32)


def _leader_rate(root, size):
    """Chance of being a leader, so that leaders stand about `size` apart whatever the density."""
    d, _ = cKDTree(root).query(root[:: max(1, len(root) // 20000)], k=9, workers=-1)
    tree = cKDTree(root[:: max(1, len(root) // 20000)])
    _, j = tree.query(root, workers=-1)
    per_area = 8 / (np.pi * d[j, -1] ** 2)
    return 1 / (0.35 * per_area * size**2)


def grow(sk, paint, count, K, pick, rng, colour=True):
    q = sk.q
    c = sk.R[q].mean(1)
    a, b, cc, d = (sk.P[q[:, i]] for i in range(4))
    area = np.linalg.norm(np.cross(cc - a, d - b), axis=1) / 2
    n = unit(sk.N[q].mean(1))
    eye = sk.s["cam"][:3, 3]
    mid = sk.P[q].mean(1)
    facing = np.sum(unit(eye - mid) * n, 1)
    # On screen? Hair well outside the picture only casts light, so it can be thin.
    M = np.linalg.inv(sk.s["cam"])
    v = mid @ M[:3, :3].T + M[:3, 3]
    k = float(sk.s["lens"]) / 36 * 2
    sx = v[:, 0] / -v[:, 2] * k
    seen = smooth(-0.55, 0.0, facing) * smooth(1.25, 1.05, sx) * 0.92 + 0.08
    bare = np.maximum(Paint.leather(c), smooth(0.0006, 0.0002, paint.lips.query(c)[0]))
    bare = np.maximum(bare, smooth(0.0013, 0.0008, paint.balls.query(c)[0]))
    w = area * seen * pick(c) * np.maximum(np.clip(sk.s["w_densitycorr"][q].mean(1) * 2.5, 0, 1), Paint.ear(c)) * (sk.s["m"] == 0) * (1 - bare) * (mid[:, 2] > FLOOR)
    quad = rng.choice(len(q), count, p=w / w.sum()).astype(np.int32)
    uv = rng.random((count, 2)).astype(np.float32)
    rest, rn = sk.at(quad, uv, sk.R), unit(sk.at(quad, uv, sk.RN))
    root, nn = sk.at(quad, uv, sk.P), unit(sk.at(quad, uv, sk.N))
    comb, comb_r = unit(sk.at(quad, uv, sk.comb)), unit(sk.at(quad, uv, sk.comb_rest))
    f = regions(rest, rn)
    r = rng.random((6, count)).astype(np.float32)
    lid = paint.balls.query(rest, workers=-1)[0]
    f["length"] = np.where(lid < 0.006, np.minimum(f["length"], np.interp(lid, [0.0010, 0.0030, 0.006], [0.0022, 0.0028, 0.0042])), f["length"])
    f["length"] = np.where(f["ear"] > 0.5, np.interp(paint.rim.query(rest, workers=-1)[0], [0, 0.002, 0.005], [0.0011, 0.0017, 0.0026]), f["length"])
    f["length"] = f["length"] * (0.70 + 0.35 * r[0] ** 0.7)
    # Long fur lies in locks of different lengths, over a shorter, greyer undercoat.
    long = smooth(0.018, 0.036, f["length"])
    under = (r[5] < 0.28) * long
    f["length"] = f["length"] * (1 + long * (0.45 * smooth(0.25, 0.75, noise(rest, 105, 51)) - 0.22)) * (1 - 0.40 * under)
    f["length"] = f["length"] * (1 - 0.55 * f["throat"] * r[1])  # no edge under his chin: the hairs end one by one
    # Nothing hangs over his nose or his lips.
    edge = np.minimum(paint.lips.query(rest)[0], np.linalg.norm((rest - [0, -0.1235, 0.0790]) / [1.6, 1, 1], axis=1) - 0.0035)
    f["length"] = np.minimum(f["length"], np.where(f["head"] > 0.5, 0.0011 + np.interp(edge, [0, 0.008, 0.016, 0.026], [0, 0.0044, 0.0120, 0.0560]), 9))
    f["length"] = np.minimum(f["length"], 0.005 + 0.90 * (root[:, 2] - FLOOR))  # his ruff ends on the floor, it does not lie on it
    lift = f["lift"] * (0.70 + 0.5 * r[1])
    lift = np.where(lid < 0.004, 0.06, lift) * (1 - 0.8 * f["ear"])
    side = np.cross(nn, comb)
    swirl = (noise(rest, 45, 21) - 0.5) * 0.6 * np.clip(f["ruff"] + 0.5 * f["jowl"] + 0.3 * (1 - f["head"]), 0, 1)
    start = unit(comb * (1 - lift)[:, None] + nn * lift[:, None] + side * (swirl + (r[2] - 0.5) * np.interp(f["length"], [0.01, 0.03], [0.22, 0.10]))[:, None])
    pts = drape(root - nn * 0.0003, start, f, sk.tree, sk.P, sk.N, K, rng)
    L, tufts = f["length"], (1 - f["ear"]) * (1 - f["paw"])
    pts = clump(pts, root, L, f["lock"], np.interp(L, [0.003, 0.010, 0.03, 0.06], [0.16, 0.30, 0.60, 0.70]) * tufts, rng, 1.05, f["curl"])
    pts = clump(pts, root, L, f["lock"] * 0.30, np.interp(L, [0.003, 0.010, 0.03], [0.12, 0.34, 0.55]) * tufts, rng, 1.0)
    # Colour: what the map says where the hair starts and where it ends.
    reach = np.minimum(L, 0.020)[:, None]
    c0, c1 = paint.coat(rest + comb_r * reach * 0.15, rn, r[3]), paint.coat(rest + comb_r * reach * 0.75, rn, r[3])
    t = np.linspace(0, 1, K)[None, :, None]
    col = c0[:, None] * (1 - t) + c1[:, None] * t
    # His long fur runs from grey to cream without a line anywhere: cheeks, neck, nape and ruff take their colour from where they hang.
    trunk = smooth(0.005, -0.03, rest[:, 1]) * smooth(0.012, 0.030, rest[:, 2]) * (1 - f["head"]) * (1 - f["limb"]) * (1 - 0.6 * f["nape"])
    hang = np.maximum(f["head"] * np.maximum(f["jowl"] * smooth(0.010, 0.020, L), f["throat"] * smooth(0.004, 0.012, L)), trunk) * (1 - f["ear"])
    at = np.nonzero(hang > 0.02)[0]
    stops = np.array([0, K // 2, K - 1])
    got = np.stack([paint.draped(pts[at, i] + rng.normal(0, 0.0035, (len(at), 3))) for i in stops], 1)
    got *= np.interp(r[3, at], [0, 0.25, 0.7, 1], [0.62, 0.90, 1.08, 1.25])[:, None, None]
    here = _along(got, stops, K)
    col[at] += (here - col[at]) * hang[at, None, None]
    # Short face hair takes the colour of the place it finally lies on, so his markings stay sharp.
    lie = f["head"] * smooth(0.020, 0.010, L)
    at = np.nonzero(lie > 0.02)[0]
    if len(at):
        stops, got = [1, (K - 1) // 2, K - 1], []
        for i in stops:
            q3 = pts[at, i]
            _, j = sk.tree.query(q3, workers=-1)
            place = sk.R[j] + np.einsum("nji,nj->ni", sk.basis()[j], q3 - sk.P[j])
            place -= sk.RN[j] * np.sum((place - sk.R[j]) * sk.RN[j], 1, keepdims=True)
            got.append(paint.coat(place, sk.RN[j], r[3, at]))
        here = _along(np.stack(got, 1), stops, K)
        col[at] += (here - col[at]) * lie[at, None, None]
    col = col * (1 - 0.32 * f["throat"])[:, None, None]  # in the shadow of his chin
    light = col.mean(2, keepdims=True)
    pale = smooth(0.25, 0.6, light)
    # Ticking: every grey hair has a pale band and a dark tip.
    band = np.interp(np.clip(t + 0.16 * (r[5, :, None, None] - 0.5), 0, 1), [0, 0.30, 0.55, 0.74, 0.90, 1], [0.85, 0.85, 1.32, 1.30, 0.50, 0.42])
    grey = smooth(0.62, 0.35, light) * smooth(0.03, 0.09, light) * ((1 - 0.8 * f["paw"]))[:, None, None]
    col = col * (1 + (band - 1) * grey * np.interp(L, [0.003, 0.008], [0.6, 1.0])[:, None, None])
    plush = np.interp(np.clip(t + 0.24 * (r[5, :, None, None] - 0.5), 0, 1), [0, 0.35, 0.50, 0.66, 0.78, 1], [0.7, 0.8, 3.0, 2.6, 0.5, 0.35])
    col = col * (1 + (plush - 1) * f["crown"][:, None, None])
    base = np.interp(t, [0, 0.35, 1], [0.55, 0.95, 1.0]) * (1 - pale) + np.interp(t, [0, 0.4, 1], [0.45, 0.88, 1.0]) * pale
    col = col * base * (0.82 + 0.36 * r[4])[:, None, None]
    col = col * (1 - under[:, None, None] * np.array([0.52, 0.48, 0.40]))
    rad = np.interp(L, [0.002, 0.008, 0.03, 0.06], [0.000044, 0.000054, 0.000068, 0.000074]) * (0.75 + 0.5 * r[4])
    return dict(quad=quad, uv=uv, pts=pts, rad=rad.astype(np.float32), col=np.clip(col, 0.003, 0.93).astype(np.float32))


def _along(got, stops, K):
    """Colours given at three points of each hair, spread over all its points."""
    x, stops = np.arange(K), np.array(stops)
    lo = np.clip(np.searchsorted(stops, x, "right") - 1, 0, 1)
    a = np.clip((x - stops[lo]) / (stops[lo + 1] - stops[lo]), 0, 1)
    return got[:, lo] * (1 - a)[None, :, None] + got[:, lo + 1] * a[None, :, None]


def ear_wisps(sk, paint, rng, K=9):
    """Long, nearly straight pale strands that start at the inner edge of each ear and sweep outward across it, and a few dark hairs at each tip."""
    q, c = sk.q, sk.R[sk.q].mean(1)
    ax, z, side = np.abs(c[:, 0]), c[:, 2], np.sign(c[:, 0])
    t = np.clip((z - 0.1125) / 0.0165, 0, 1)
    edge = (paint.rim.query(c)[0] < 0.0030) & (Paint.ear(c) > 0.2) & (ax < 0.0275 + (z - 0.1135) * 0.32) & (z > 0.1115) & (z < 0.1262)
    tip = (z > 0.1412) & (ax > 0.03)
    out = []
    for name, sel, strands, each in (("wisps", edge & (c[:, 0] > 0), 100, 5), ("far", edge & (c[:, 0] < 0), 45, 4), ("tuft", tip, 26, 3)):
        at = np.nonzero(sel)[0]
        assert len(at), f"no place for ear {name}"
        n = strands * each
        quad = np.repeat(rng.choice(at, strands), each).astype(np.int32)
        uv = rng.random((n, 2)).astype(np.float32)
        u, g = t[quad][:, None], np.repeat(rng.normal(0, 1, (strands, 4)), each, 0)
        if name != "tuft":  # low on the ear they lie almost level, higher up they follow the ear
            d = np.array([0.93, -0.16, 0.22]) * (1 - u) + np.array([0.62, -0.13, 0.76]) * u + g[:, :3] * 0.07 + rng.normal(0, 0.025, (n, 3))
            if name == "far":
                d = d * 0.4 + np.array([0.25, -0.35, 0.80]) * 0.6
            L, col, rad = (0.0300 - 0.0130 * u[:, 0]) * (0.55 if name == "far" else 1), SILVER * 0.55 + WHITE * 0.45, 0.000048
        else:
            d = np.array([0.10, 0.02, 1.0]) + g[:, :3] * 0.13 + rng.normal(0, 0.03, (n, 3))
            L, col, rad = np.full(n, 0.0085), INK * 1.3, 0.000050
        d[:, 0] *= side[quad]
        way = _carry_some(sk, q[quad, 0], unit(d))
        L = (L * np.clip(0.80 + 0.22 * g[:, 3], 0.45, 1.2) * rng.uniform(0.85, 1.05, n))[:, None, None]
        w = np.linspace(0, 1, K)[None, :, None]
        root = sk.at(quad, uv, sk.P)
        bow = np.cross(way, _carry_some(sk, q[quad, 0], np.tile([0.0, 1.0, 0.0], (n, 1)))) * side[quad][:, None]
        pts = root[:, None] + way[:, None] * L * w + (bow[:, None] * 0.10 * g[:, :1, None] + np.array([0, 0, -0.10])) * L * w**2
        assert pts.shape == (n, K, 3)
        shade = np.linspace(0.75, 1, K)[None, :, None] * rng.uniform(0.75, 1.1, (n, 1, 1))
        out.append(dict(quad=quad, uv=uv, pts=pts.astype(np.float32), rad=(rad * rng.uniform(0.7, 1.3, n)).astype(np.float32), col=(col[None, None] * shade).astype(np.float32)))
    return out


def _carry_some(sk, v, vec):
    """A standing-pose direction at vertex v, in the rest pose of the lying cat."""
    return unit(np.einsum("nij,nj->ni", sk.basis()[v], vec))


def whiskers(sk, build, rng, K=14):
    from numpy import load
    g = load(build + "/kit.npz")["hair_whiskers"]
    _, v = sk.tree_kit.query(g[:, 0])
    d = unit(g[:, 2] - g[:, 0])
    n = len(g)
    d[:, 2] -= 0.10
    d[:, 1] += 0.22
    # A few long hairs above each eye.
    brow = np.array([[s * x, -0.110, z] for s in (1, -1) for x, z in ((0.0135, 0.1070), (0.0155, 0.1075), (0.0175, 0.1065))])
    _, bv = cKDTree(sk.R).query(brow)
    bd = unit(np.array([[s * a, -0.45, b] for s in (1, -1) for a, b in ((0.35, 1.0), (0.7, 0.85), (0.95, 0.6))]))
    v, d = np.concatenate([v, bv]), np.concatenate([unit(d), bd])
    L = np.concatenate([np.linalg.norm(g[:, -1] - g[:, 0], axis=1) * rng.uniform(1.5, 2.1, n), rng.uniform(0.012, 0.020, len(bv))])
    d = _carry_some(sk, v, d)
    quad = np.array([np.nonzero((sk.q == k).any(1))[0][0] for k in v], np.int32)
    corner = np.array([np.nonzero(sk.q[a] == k)[0][0] for a, k in zip(quad, v)])
    uv = np.array([[0, 0], [1, 0], [1, 1], [0, 1]], np.float32)[corner]
    t = np.linspace(0, 1, K)[None, :, None]
    droop = np.array([0, 0, -1.0]) * (L * rng.uniform(0.12, 0.34, len(L)))[:, None]
    pts = (sk.P[v][:, None] + d[:, None] * L[:, None, None] * t + droop[:, None] * t**2).astype(np.float32)
    rad = np.where(np.arange(len(L)) < n, 0.000165, 0.000060).astype(np.float32)
    return dict(quad=quad, uv=uv, pts=pts, rad=rad, col=np.full((len(L), K, 3), 0.88, np.float32))


def frame(V, N, q, quad, uv):
    """Where each hair stands and which way its skin faces. shoot.py has the same few lines."""
    a, b, c, d = (V[q[quad, i]] for i in range(4))
    u, v = uv[:, :1], uv[:, 1:]
    o = (a * (1 - u) + b * u) * (1 - v) + (d * (1 - u) + c * u) * v
    na, nb, nc, nd = (N[q[quad, i]] for i in range(4))
    n = unit((na * (1 - u) + nb * u) * (1 - v) + (nd * (1 - u) + nc * u) * v)
    e = b - a + c - d
    e = unit(e - n * np.sum(e * n, 1, keepdims=True))
    return o, np.stack([e, np.cross(n, e), n], 2)


def tie(sk, h):
    o, F = frame(sk.P, sk.N, sk.q, h["quad"], h["uv"])
    h["loc"] = np.einsum("nji,nkj->nki", F, h["pts"] - o[:, None]).astype(np.float32)
    return h


def skin_colour(sk, paint):
    """What shows between the hairs, plus nose leather, eyelid rims and the inside of the ears."""
    p, n = sk.R, sk.RN
    c = paint.coat(p, n, np.full(len(p), 0.5, np.float32))
    c = mix(c * 0.85, SKIN * 0.8, np.full(len(p), 0.08))
    ax = np.abs(p[:, 0])
    bald = smooth(0.45, 0.15, sk.s["w_densitycorr"])
    inner = Paint.ear(p) * bald
    c = mix(c, srgb(0x4E423B), inner)
    nose = Paint.leather(p)
    # His nose is brick red with dark nostrils and a dark outline, as the front photo has it.
    red = np.clip(paint.front.sample(paint.front.pixel(p)) * FRONT_GAIN * 1.55, 0.004, 0.2)
    c = mix(c, red * (0.85 + 0.3 * noise(p, 900, 3))[:, None], nose)
    c = mix(c, INK * 0.4, smooth(0.0030, 0.0018, np.hypot(ax - 0.0068, (p[:, 2] - 0.0783) * 1.5)) * smooth(-0.119, -0.121, p[:, 1]))
    mid = np.array([0, 0, 0.0788])
    inside = Paint.leather((p - mid) * [1.22, 1, 1.30] + mid)
    c = mix(c, INK * 0.8, nose * (1 - inside) * 0.92)
    c = mix(c, INK, smooth(0.0010, 0.0004, paint.lips.query(p)[0]) * 0.9)
    lid = paint.balls.query(p)[0]
    c = mix(c, srgb(0x3A2820), smooth(0.0018, 0.0011, lid) * smooth(-0.098, -0.104, p[:, 1]))
    c = mix(c, INK * 0.25, smooth(0.0012, 0.0008, lid))
    return np.concatenate([c, nose[:, None]], 1).astype(np.float32)


def main():
    a = argparse.ArgumentParser()
    a.add_argument("build"), a.add_argument("ref"), a.add_argument("clean")
    a.add_argument("--n", type=int, default=400000)
    a = a.parse_args()
    t0 = time.time()
    rng = np.random.default_rng(7)
    sk = Skin(a.build)
    _, at = sk.tree_kit.query(np.load(a.build + "/kit.npz")["hair_whiskers"][:, 0])
    # His lips: where skin that follows the jaw meets skin that does not.
    jw, e = sk.s["w_jaw"], np.concatenate([sk.q[:, [i, (i + 1) % 4]] for i in range(4)])
    e = e[((jw[e[:, 0]] - 0.5) * (jw[e[:, 1]] - 0.5) < 0) & (sk.R[e].mean(1)[:, 1] < -0.098) & (sk.RN[e].mean(1)[:, 1] < 0.3)]
    # In front the jaw's hold fades out before the lips, so that part is given, on the kitten's face.
    half = np.array([[0, -0.1206, 0.0745], [0.0020, -0.1202, 0.0743], [0.0048, -0.1187, 0.0738], [0.0078, -0.1148, 0.0739], [0.0102, -0.1105, 0.0745]])
    s = np.linspace(0, 4, 60)
    half = np.stack([np.interp(s, range(5), half[:, i]) for i in range(3)], 1)
    front = np.concatenate([half, half * [-1, 1, 1]])
    dist, j = sk.tree_kit.query(front, k=3)
    w = 1 / (dist + 1e-5)
    lips = np.concatenate([sk.R[e].mean(1), np.sum(sk.R[j] * w[..., None], 1) / w.sum(1, keepdims=True)])
    paint = Paint(a.ref, a.clean, sk.s, cKDTree(sk.R[at]), cKDTree(lips))
    is_head = lambda c: smooth(-0.050, -0.068, c[:, 1]) * smooth(0.056, 0.070, c[:, 2])
    jowl = lambda c: smooth(0.021, 0.034, np.abs(c[:, 0])) * smooth(0.104, 0.084, c[:, 2])
    near = lambda c: np.interp(np.linalg.norm(c - [0, -0.124, 0.082], axis=1), [0, 0.02, 0.05], [3.2, 2.6, 1.4])
    short = grow(sk, paint, int(a.n * 0.42), 7, lambda c: is_head(c) * near(c) + 1e-4, rng)
    body = grow(sk, paint, int(a.n * 0.58), 12, lambda c: (1 - is_head(c)) * (1 + 1.6 * smooth(0.03, -0.03, c[:, 1])) * (1 + 3.0 * smooth(0.016, -0.012, c[:, 2])), rng)
    sets = dict(short=short, body=body, white=whiskers(sk, a.build, rng))
    wisps = ear_wisps(sk, paint, rng)
    if wisps:
        sets["ears"] = {k: np.concatenate([w[k] for w in wisps]) for k in wisps[0]}
    out = dict(skin=skin_colour(sk, paint))
    for name, h in sets.items():
        tie(sk, h)
        for k in ("quad", "uv", "loc", "rad", "col"):
            out[f"{name}_{k}"] = h[k]
        print(name, len(h["quad"]))
    np.savez(a.build + "/groom.npz", **out)
    print("groom", round(time.time() - t0, 1), "s")


if __name__ == "__main__":
    main()
