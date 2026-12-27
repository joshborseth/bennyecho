"""Benny's colours. His face is read off two of his photos, through a camera and a warp fitted to landmarks; the rest follows rules
written down from the other photos. Everything takes points in the standing pose and gives linear RGB."""
import numpy as np
from PIL import Image, ImageOps
from scipy.interpolate import RBFInterpolator
from scipy.ndimage import binary_erosion, binary_fill_holes, binary_opening, distance_transform_edt, gaussian_filter, map_coordinates, median_filter
from scipy.spatial import cKDTree
from scipy.spatial.transform import Rotation

from marks import FRONT, FRONT_CAM, HEAD, KITTEN, SIDE, SIDE_CAM

FRONT_GAIN = np.array([1.60, 1.62, 1.72], np.float32)  # exposure and white of the front photo


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def lin(c):
    c = np.asarray(c, np.float32)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4).astype(np.float32)


def srgb(h):
    return lin(np.array([(h >> 16) & 255, (h >> 8) & 255, h & 255]) / 255)


INK, CHAR, BROWN, GREY, FAWN = srgb(0x1A1614), srgb(0x38322E), srgb(0x5C534B), srgb(0x877E76), srgb(0xACA196)
SILVER, OAT, CREAM, WHITE = srgb(0xC9C1B8), srgb(0xD9BC9C), srgb(0xF4D3AE), srgb(0xFBE6CC)
SKIN = srgb(0x6B4A40)
_g = np.random.default_rng(3).random((40, 40, 40), np.float32)


def noise(p, f, seed=0.0):
    return map_coordinates(_g, p.T * f + seed * 7.31 + 60, order=1, mode="grid-wrap").astype(np.float32)


def mix(a, b, k):
    return a + (b - a) * np.clip(k, 0, 1)[:, None]


class Shot:
    """A photo with the camera that took it (marks.py), as seen from his head."""

    def __init__(self, img, marks, spots, cam):
        self.img, self.x = img, cam
        names = [k for k in marks if k in spots and k[2:] != "base"]
        q, U = self._cam(np.array([spots[k] for k in names]), cam), np.array([marks[k] for k in names], float)
        print("photo", img.shape, "error px", np.round(np.abs(q - U).mean(0), 1), "worst", names[int(np.argmax(np.linalg.norm(q - U, axis=1)))])
        # What the camera leaves over is taken out by a gentle warp that dies away outside his face.
        a = np.linspace(0, 2 * np.pi, 12, endpoint=False)
        far = np.array(cam[3:5]) + 1.1 * np.ptp(U, 0).max() * np.stack([np.cos(a), np.sin(a)], 1)
        self.fix = RBFInterpolator(np.concatenate([q, far]), np.concatenate([U - q, far * 0]), kernel="linear", smoothing=1)
        self.eye = np.array(HEAD) + self._rot(cam).inv().apply([0, 0, -cam[5]])

    @staticmethod
    def _rot(x):
        # camera axes: x right, y down, z away. He looks along -y at a yaw of 0; image right is his left (+x).
        return Rotation.from_euler("xyz", x[:3]) * Rotation.from_matrix(np.array([[1, 0, 0], [0, 0, -1], [0, 1, 0]]))

    def _cam(self, P, x):
        q = self._rot(x).apply(P - np.array(HEAD))
        z = q[:, 2] + x[5]
        return np.stack([x[3] + x[6] * q[:, 0] / z, x[4] + x[6] * q[:, 1] / z], 1)

    def pixel(self, P):
        q = self._cam(P, self.x)
        return q + self.fix(q)

    def sample(self, u):
        return np.stack([map_coordinates(self.img[..., i], [u[:, 1], u[:, 0]], order=1, mode="nearest") for i in range(3)], 1)

    def look(self, P, N):
        """Colour at points, and how squarely the camera saw them."""
        u = self.pixel(P)
        h, w = self.img.shape[:2]
        d = self.eye - P
        face = np.sum(d / np.linalg.norm(d, axis=1, keepdims=True) * N, 1)
        inside = (u[:, 0] > 5) & (u[:, 0] < w - 5) & (u[:, 1] > 5) & (u[:, 1] < h - 5)
        return self.sample(u), np.where(inside, face, 0)


def clean(img, k, blur, more):
    """No whiskers, no sensor noise, and his markings a little stronger than their surroundings."""
    img = np.stack([median_filter(img[..., i], k) for i in range(3)], -1)
    img = lin(gaussian_filter(img, (blur, blur, 0)))
    g = light(img) + 0.004
    return img * ((g / gaussian_filter(g, img.shape[0] / 60)) ** more)[..., None]


def light(c):
    return c @ np.array([0.30, 0.55, 0.15], np.float32)


class Paint:
    @staticmethod
    def leather(p):
        """How much a point belongs to the bare skin of his nose: a rounded triangle, wide at the top."""
        x, y, z = p.T
        t = (z - 0.0743) / 0.0080
        half = 0.0014 + 0.0056 * smooth(0.0, 0.62, t)
        top = 1.0 - 0.16 * (np.abs(x) / 0.007) ** 2
        return smooth(half + 0.0004, half - 0.0004, np.abs(x)) * smooth(top + 0.05, top - 0.05, t) * smooth(-0.03, 0.03, t) * smooth(-0.1175, -0.1190, y)

    def __init__(self, ref, clean_dir, skin, dots=None, lips=None):
        self.lips, self.dots, V = lips, dots, skin["rest"]
        spots = {k: V[np.argmin(np.linalg.norm(skin["kit"] - np.array(p), axis=1))] for k, p in KITTEN.items()}
        # The edge of his ears, where their skin turns from front to back.
        bend = np.zeros(len(V))
        for a in range(4):
            i, j = skin["q"][:, a], skin["q"][:, (a + 1) % 4]
            k = np.linalg.norm(skin["rest_n"][i] - skin["rest_n"][j], axis=1) / (np.linalg.norm(V[i] - V[j], axis=1) + 1e-6)
            np.maximum.at(bend, i, k), np.maximum.at(bend, j, k)
        self.rim = cKDTree(V[(self.ear(V) > 0.3) & (bend > 800)])
        self.skin, self.bald = cKDTree(V), smooth(0.92, 0.70, skin["w_densitycorr"])  # the artist left the inside of the ears bare
        # The eyelids: how far each place is from the eyeball.
        self.balls = cKDTree(skin["eyeballs"])
        photo = lambda f: np.asarray(ImageOps.exif_transpose(Image.open(f"{ref}/{f}")).convert("RGB"), np.float32) / 255
        self.front = Shot(clean(photo("face-front.jpg"), 5, 0.9, 0.35), FRONT, spots, FRONT_CAM)
        b = photo("three-quarter.jpg")
        self.side = Shot(clean(b, 3, 0.7, 0.10), SIDE, spots, SIDE_CAM)
        # Same fur, same colour: the front photo was taken in white light, so it sets the colour of the warm three-quarter one.
        P, N = V, skin["rest_n"]
        k = (P[:, 1] < -0.09) & (P[:, 0] > 0.004) & (P[:, 0] < 0.03) & (P[:, 2] > 0.085)
        (cs, ws), (cf, wf) = self.side.look(P[k], N[k]), self.front.look(P[k], N[k])
        ok = (ws > 0.5) & (wf > 0.5) & (light(cs) > 0.03)
        self.side_gain = np.median(cf[ok] / cs[ok], 0) * FRONT_GAIN
        print("side gain", self.side_gain.round(2), "from", ok.sum(), "places")
        self.inside = lambda u: map_coordinates(cat.astype(np.float32), [u[:, 1], u[:, 0]], order=1, mode="nearest")
        # His long fur in the three-quarter photo, without the single hairs and with the pillow painted out.
        cut = np.asarray(Image.open(clean_dir + "/dark.png").convert("RGB"), np.int32)[30 : 30 + b.shape[0], 100 : 100 + b.shape[1]]
        cat = binary_erosion(binary_fill_holes(binary_opening(np.abs(cut - [31, 27, 38]).sum(2) > 40, iterations=2)), iterations=9, border_value=1)
        w = gaussian_filter(cat.astype(np.float32), 5)[..., None] + 1e-6
        soft = gaussian_filter(lin(b) * cat[..., None], (5, 5, 0)) / w
        i = distance_transform_edt(~cat, return_distances=False, return_indices=True)
        self.long, self.cam = soft[i[0], i[1]], (np.linalg.inv(skin["cam"]), float(skin["lens"]))

    def draped(self, p):
        """Colour of his long fur at a place in the lying pose, seen by the camera that took the photo."""
        M, lens = self.cam
        v = p @ M[:3, :3].T + M[:3, 3]
        u = np.array(SIDE_CAM[3:5]) + (np.stack([v[:, 0], -v[:, 1]], 1) / -v[:, 2:]) * SIDE_CAM[6]
        c = np.stack([map_coordinates(self.long[..., i], [u[:, 1], u[:, 0]], order=1, mode="nearest") for i in range(3)], 1) * self.side_gain
        g = light(c)[:, None]
        c = c / g
        warm = smooth(0.25, 0.75, g[:, 0])[:, None]  # grey stays cool, pale fur is cream: white hair loses most of its colour in the light
        tone = np.array([1.12, 0.98, 0.80]) * (1 - warm) + np.array([1.40, 0.92, 0.60]) * warm
        c = tone + (c - [1.10, 1.0, 0.82]) * 0.4
        return np.clip(c * 0.70 * g**1.6, 0.01, 0.86).astype(np.float32)

    def face(self, p, n):
        """Photo colour on his head with the light taken out: the front photo in the middle, the three-quarter one on his cheeks."""
        flip = np.where(p[:, :1] < 0, -1, 1) * np.array([[1, 0, 0]]) + np.array([[0, 1, 1]])
        real = smooth(-0.016, -0.010, p[:, 0])  # the far side of his nose and forehead as it really is, his far cheek like the near one
        (cs, ws), (co, wo) = self.side.look(p * flip, n * flip), self.side.look(p, n)
        k = real * smooth(0.15, 0.35, wo)
        cs, ws = mix(cs, co, k), ws + (wo - ws) * k
        ws = ws * smooth(0.3, 0.9, self.inside(self.side.pixel(p * flip)))
        (cf, wf), (co, wo) = self.front.look(p * flip, n * flip), self.front.look(p, n)
        cf, wf = mix(cf, co, real), wf + (wo - wf) * real
        ws = smooth(0.0, 0.35, ws)
        u = self.front.pixel(p)  # what lies above his crown in the photo is the floor behind him
        wf = wf * smooth(4, 24, u[:, 1] - np.interp(u[:, 0], [380, 639, 890], [385, 345, 352]))
        wf = smooth(0.25, 0.55, wf) * (0.02 + smooth(0.030, 0.019, np.abs(p[:, 0])))
        ws = ws * (1 - np.clip(wf, 0, 1)) + 1e-6 * ws
        both = ws + wf + 1e-9
        c = (cf * FRONT_GAIN * wf[:, None] + cs * self.side_gain * ws[:, None]) / both[:, None]
        return np.clip(c, 0, 2), smooth(0.0, 0.5, both)

    @staticmethod
    def ear(p):
        ax = np.abs(p[:, 0])
        base, tip = np.array([0.0295, -0.080, 0.1135]), np.array([0.0395, -0.087, 0.138])
        d = (tip - base) / np.linalg.norm(tip - base)
        q = np.stack([ax, p[:, 1], p[:, 2]], 1) - base
        return smooth(-0.004, 0.006, q @ d) * smooth(0.020, 0.0245, ax) * smooth(0.1085, 0.1160, p[:, 2])

    def coat(self, p, n, r):
        """Colour of the hair that shows at p (standing pose), for hairs with random number r."""
        x, y, z = p.T
        ax = np.abs(x)
        w1, w2 = noise(p, 60, 1) - 0.5, noise(p, 150, 2) - 0.5
        pick = lambda a, b, c, k1, k2: np.where((r < k1)[:, None], a, np.where((r < k2)[:, None], b, c))
        # Body: grey-brown over cream, a dark line along the spine, paler towards the belly.
        up = n[:, 2]
        c = pick(GREY, FAWN, OAT, 0.30, 0.65)
        c = mix(c, OAT, smooth(0.35, -0.5, up + 0.8 * w1))
        c = mix(c, CREAM, smooth(0.075, 0.030, z + 0.03 * w1) * smooth(-0.09, 0.03, -y + 0.05) * 0.8)
        c = mix(c, pick(CHAR, BROWN, GREY, 0.45, 0.85), smooth(0.016, 0.004, ax + 0.012 * w1) * smooth(0.0, 0.06, y) * smooth(0.2, 0.7, up) * 0.85)
        # Pale collar behind the head, white-cream ruff and chest.
        ruff = smooth(0.020, -0.030, y) * smooth(0.02, 0.05, z)
        c = mix(c, mix(np.repeat(CREAM[None], len(p), 0), WHITE, 0.3 + r), ruff * 0.96)
        nape = smooth(0.02, -0.035, y) * smooth(0.3, 0.9, up)
        c = mix(c, pick(GREY, FAWN, OAT, 0.2, 0.5), nape * 0.75)
        # The grey-brown of his cheeks runs down the sides of his neck.
        side = smooth(-0.018, -0.058, y + 0.02 * w1) * smooth(0.010, 0.024, ax) * smooth(0.050, 0.084, z + 0.02 * w1)
        c = mix(c, pick(GREY, FAWN, OAT, 0.35, 0.65), side * 0.9)
        # Front legs: dark tabby with bands, white paws.
        band = 0.5 + 0.5 * np.sin(z * 520 + 5 * w1 + 3 * w2)
        dark = pick(CHAR, BROWN, GREY, 0.40, 0.75) * (0.45 + 1.1 * band[:, None] ** 2) * (0.6 + 0.8 * noise(p, 420, 63))[:, None]
        c = mix(c, dark, smooth(0.042, 0.028, z + 0.012 * w1) * smooth(0.02, -0.01, y) * smooth(0.010, 0.018, ax))
        c = mix(c, dark * 1.3, smooth(0.030, 0.012, z + 0.012 * w1) * smooth(0.05, 0.07, y) * 0.6)
        c = mix(c, WHITE, smooth(-0.033, -0.039, z + 0.006 * w1))
        # Tail: rings, almost black at the tip.
        t = np.clip((y - 0.125) / 0.20, 0, 1) * (z > 0.05)
        ring = 0.5 + 0.5 * np.sin(t * 34 + 4 * w1)
        c = mix(c, pick(INK, CHAR, BROWN, 0.5, 0.85) * (1.5 - 0.8 * ring[:, None]), smooth(0.05, 0.3, t))
        # Head: silver-grey, with gold only on the bridge of his nose and cream low on his cheeks.
        f, sure = self.face(p, n)
        lum = light(f)[:, None] + 1e-4
        f = f / lum
        gold = smooth(0.0105, 0.0060, ax) * smooth(0.0800, 0.0830, z) * smooth(0.1000, 0.0920, z) * smooth(-0.108, -0.113, y)
        low = smooth(0.092, 0.078, z)
        f = mix([[1.05, 1.0, 0.90]] + (f - [1.05, 1.0, 0.90]) * 0.35, [[1.12, 1.0, 0.76]] + (f - [1.09, 1.0, 0.83]) * 0.45, low)
        f = mix(f, [[1.27, 1.0, 0.58]], gold * 0.85)
        f = np.clip(f * 0.44 * (lum + 0.050) ** (1.20 + 0.20 * low[:, None]), 0.003, 0.92)
        assert f.shape == p.shape
        # Where neither photo looks: grey on top, fading into the white of his throat.
        back = mix(pick(CHAR, BROWN, GREY, 0.35, 0.7), pick(BROWN, FAWN, OAT, 0.35, 0.75), smooth(0.098, 0.084, z + 0.03 * w1))
        back = mix(back, np.repeat(CREAM[None], len(p), 0), smooth(0.080, 0.066, z + 0.03 * w1))
        back = mix(back, pick(INK, CHAR, BROWN, 0.45, 0.85), smooth(0.110, 0.115, z))
        f = mix(back, f, sure)
        f = f * (1 - 0.66 * smooth(0.109, 0.117, z) * smooth(0.028, 0.018, ax))[:, None]  # his crown is the darkest part
        # Behind his ears he is dark, down to where the ruff begins.
        cap = smooth(0.024, 0.031, ax) * smooth(0.093, 0.103, z) * smooth(-0.093, -0.085, y)
        f = f * mix(np.ones((len(p), 1)), np.minimum(1, 0.07 / (light(f)[:, None] + 1e-4)), cap)
        # Lighter grey between his eyes and beside his nose, where the photos are in shadow.
        between = smooth(0.0085, 0.0045, ax) * smooth(0.0915, 0.0950, z) * smooth(0.1060, 0.1010, z) + smooth(0.0055, 0.0075, ax) * smooth(0.0135, 0.0100, ax) * smooth(0.0795, 0.0820, z) * smooth(0.0905, 0.0880, z)
        f = f * (1 + 1.5 * np.clip(between, 0, 1) * smooth(-0.105, -0.110, y) * smooth(0.10, 0.03, f.mean(1)))[:, None]
        # Every hair is its own shade, and so is every little tuft: that is the salt and pepper in his grey.
        fleck = 0.35 + 1.3 * (0.6 * noise(p, 1050, 61) + 0.4 * noise(p, 520, 62))
        f = f * (1 + (fleck - 1) * smooth(0.45, 0.20, f.mean(1)) * (1 - gold))[:, None]
        f = f * mix(np.ones((len(p), 3)), np.interp(r, [0, 0.3, 0.7, 1], [0.42, 0.80, 1.12, 1.75])[:, None] * np.ones(3), smooth(0.62, 0.30, f.mean(1)))
        # Round his eyes: a pale band above and below, and the dark line from the inner corner down beside his nose.
        lid = self.balls.query(p, workers=-1)[0]
        ring = np.where(z < 0.0950, smooth(0.0036, 0.0020, lid), 0) * smooth(-0.098, -0.104, y) * smooth(0.0095, 0.0125, ax)
        f = mix(f, np.repeat(srgb(0xEFE5D6)[None], len(p), 0), ring * 0.45)
        a, b = np.array([0.0082, 0.0912]), np.array([0.0078, 0.0850])
        t = np.clip(((ax - a[0]) * (b - a)[0] + (z - a[1]) * (b - a)[1]) / np.sum((b - a) ** 2), 0, 1)
        off = np.hypot(ax - a[0] - t * (b - a)[0], z - a[1] - t * (b - a)[1])
        f = mix(f, INK, smooth(0.0012, 0.0005, off + 0.0006 * w2) * smooth(-0.106, -0.110, y) * (0.85 - 0.45 * t))
        # Muzzle, chin, lips and throat are white, whatever the shadows in the photos say; dark dots where the whiskers grow.
        white = smooth(0.0800, 0.0765, z + 0.30 * np.maximum(ax - 0.010, 0) + 0.004 * w2) * smooth(-0.075, -0.09, y)
        f = mix(f, np.repeat(WHITE[None], len(p), 0), white * (0.14 + 0.25 * smooth(0.0700, 0.0670, z)))
        if self.dots is not None:
            near, _ = self.dots.query(p, workers=-1)
            f = mix(f, CHAR, smooth(0.0011, 0.0005, near) * 0.75)
        # Ears: dark behind, grey inside, a thin golden rim, dark at the very tip.
        ear = self.ear(p)
        inside = self.bald[self.skin.query(p, workers=-1)[1]]
        f = mix(f, pick(INK, CHAR, BROWN, 0.35, 0.8), ear * (1 - inside) * smooth(-0.55, 0.0, n[:, 1]))
        f = mix(f, pick(CHAR, GREY, FAWN, 0.35, 0.80), ear * inside)
        f = mix(f, pick(srgb(0x5E4A33), srgb(0x7E6444), srgb(0x997C58), 0.35, 0.75), ear * smooth(0.0006, 0.0001, self.rim.query(p, workers=-1)[0]) * 0.6)
        f = mix(f, INK, smooth(0.1375, 0.1420, z) * ear * 0.9)
        # The line of his lips and the groove below his nose.
        if self.lips is not None:
            d, _ = self.lips.query(p, workers=-1)
            f = mix(f, INK, smooth(0.0011, 0.0005, d) * 0.85)
        f = mix(f, INK, smooth(0.0007, 0.0002, ax) * smooth(0.0690, 0.0705, z) * smooth(0.0765, 0.0750, z) * smooth(-0.117, -0.119, y) * 0.7)
        head = smooth(-0.052, -0.070, y) * smooth(0.058, 0.070, z)
        return mix(c, f.astype(np.float32), head).astype(np.float32)
