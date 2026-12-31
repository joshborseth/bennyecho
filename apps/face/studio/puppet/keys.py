"""keys.py: his other poses, and how one drawing bends into the next.

Every pose is one drawing. For each pair of poses that follow each other, both drawings are given the same outline and the same marks
(ears, eyes, paws, ...), so each can be bent into the shape of the other. The page moves both together and changes from one to the other on the way.
Marks are pixels of each drawing. "Cat space": his feet are 0, 0, one unit is one pixel of the golden picture."""
import os
import cv2, numpy as np
from scipy.interpolate import RBFInterpolator
import core as C
from where import WORK

S = 2
#            floor  middle size
KEYS = dict(sit=(606., 252., 1.), half=(482., 258., 1.34), lie=(455., 221., 1.2118), wake=(462., 300., 1.17), curl=(455., 300., 1.16), quarter=(484., 330., 1.30), walk=(470., 330., 1.42), stretch=(478., 330., 1.50))

# The outline, clockwise from the tip of the ear on the left. The same name is the same place on him.
RIM = dict(
    sit=dict(eLt=(96, 48), eLi=(170, 74), eRi=(262, 60), eRt=(318, 14), eRo=(347, 110), r1=(440, 216), r2=(465, 252), r3=(452, 334), hrT=(411, 414), hrM=(449, 500), hrB=(420, 580), pRo=(367, 602), pRb=(328, 620), pRi=(290, 604), ch=(246, 599), pLi=(240, 600), pLb=(200, 616), pLo=(163, 602), hlB=(95, 591), hlM=(35, 495), hlT=(72, 404), l3=(53, 357), l2=(33, 293), l1=(51, 254), eLo=(109, 140)),
    half=dict(eLt=(144, 45), eLi=(200, 68), eRi=(266, 62), eRt=(314, 28), eRo=(332, 106), r1=(396, 179), r2=(416, 206), hrT=(407, 258), hrM=(461, 372), hrB=(424, 448), pRo=(350, 466), pRb=(320, 488), pRi=(293, 472), ch=(256, 448), pLi=(251, 460), pLb=(215, 479), pLo=(188, 463), hlB=(188, 445), hlM=(153, 370), hlT=(154, 346), l3=(107, 279), l2=(91, 230), l1=(105, 200), eLo=(156, 116)),
    lie=dict(eLt=(83, 78), eLi=(142, 99), eRi=(216, 83), eRt=(263, 45), eRo=(288, 128), hrT=(314, 151), hrM=(534, 288), hrB=(414, 372), aR=(428, 409), pRo=(305, 444), pRb=(262, 462), pRi=(226, 440), ch=(216, 435), pLi=(176, 430), pLb=(137, 455), pLo=(102, 440), hlB=(68, 418), hlM=(63, 395), hlT=(82, 356), l3=(66, 333), l2=(41, 286), l1=(50, 251), eLo=(91, 150)),
    wake=dict(eLt=(112, 57), eLi=(180, 76), eRi=(254, 57), eRt=(306, 13), eRo=(340, 98), r1=(401, 137), hrT=(408, 145), bk=(483, 160), hrM=(561, 325), hrB=(518, 435), b3=(420, 477), b2=(297, 487), b1=(171, 452), hlB=(133, 415), hlM=(111, 352), hlT=(127, 307), l3=(109, 299), l2=(84, 254), l1=(97, 222), eLo=(131, 140)),
    curl=dict(bk0=(105, 155), bk1=(171, 104), bk2=(210, 78), hrT=(292, 53), bk=(485, 117), hrM=(594, 330), hrB=(515, 432), b3=(454, 452), b2=(230, 460), b1=(145, 448), hlB=(84, 418), hlM=(50, 340), hlT=(38, 296)),
    quarter=dict(eLt=(301, 25), eLi=(360, 53), eRi=(405, 38), eRt=(442, 6), eRo=(456, 62), r1=(534, 179), r2=(535, 233), r3=(529, 290), rc=(479, 362), lF=(455, 379), pRo=(467, 460), pRb=(440, 476), pRi=(408, 466), ch=(396, 416), nF=(370, 416), pLi=(387, 478), pLb=(355, 497), pLo=(328, 480), fHr=(322, 457), fHl=(278, 425), gr=(259, 408), nHt=(229, 424), nHr=(240, 460), nHb=(215, 477), nHl=(188, 465), nHk=(184, 396), hlM=(173, 312), bkL=(200, 235), nb=(267, 185), l1=(260, 177), eLo=(302, 106)),
    walk=dict(eLt=(442, 45), eLi=(476, 74), eRi=(500, 74), eRt=(542, 46), eRo=(535, 90), nz=(570, 172), cn=(518, 216), r1=(546, 259), r2=(541, 294), rc=(494, 343), lF=(480, 356), pRo=(515, 456), pRb=(490, 468), pRi=(465, 462), pLi=(463, 458), pLb=(432, 475), pLo=(405, 458), eb=(370, 376), fHr=(313, 445), fHb=(290, 459), fHl=(222, 393), gr=(226, 382), nHt=(175, 398), nHr=(181, 456), nHb=(155, 466), nHl=(131, 445), nHk=(141, 366), hlM=(153, 290), bkL=(200, 207), nb=(345, 192), l1=(337, 180), eLo=(400, 118)),
    stretch=dict(eLt=(467, 171), eLi=(484, 204), eRi=(515, 215), eRt=(565, 215), eRo=(541, 246), nz=(543, 285), cn=(535, 318), r1=(532, 355), rc=(519, 372), lF=(524, 373), pRt=(600, 420), pRo=(618, 440), pRb=(598, 456), pRi=(560, 442), ch=(464, 412), pLi=(547, 468), pLb=(520, 486), pLo=(468, 465), eb=(330, 436), be=(262, 400), gr=(196, 381), nHt=(150, 377), nHr=(146, 388), nHb=(120, 401), nHl=(96, 387), nHk=(84, 325), hlM=(113, 268), bkL=(165, 213), nb=(347, 218), l1=(358, 204), eLo=(436, 192)),
)
# Marks inside him.
IN = dict(
    sit=dict(yL=(181, 176), yR=(275, 160), no=(233, 222), mo=(235, 245), mL=(178, 246), mR=(293, 232), cn=(245, 287), br=(225, 84), f1=(236, 514), f2=(191, 395), f3=(337, 400), kR=(378, 490), kL=(130, 492)),
    half=dict(yL=(202, 147), yR=(273, 142), no=(236, 183), mo=(237, 199), mL=(196, 197), mR=(281, 190), cn=(243, 230), br=(231, 77), f1=(234, 391), f2=(200, 305), f3=(309, 312), kR=(378, 373), kL=(186, 380), r3=(405, 267)),
    lie=dict(yL=(160, 188), yR=(236, 174), no=(207, 224), mo=(209, 242), mL=(159, 247), mR=(253, 232), cn=(212, 280), br=(183, 108), f1=(209, 407), f2=(162, 348), f3=(311, 356), r1=(362, 191), r2=(376, 220), r3=(370, 290), kR=(400, 350), kL=(100, 372)),
    wake=dict(yL=(202, 167), yR=(281, 147), no=(251, 200), mo=(254, 214), mL=(206, 217), mR=(299, 200), cn=(262, 249), br=(222, 77), r2=(420, 181), r3=(401, 236), t1=(160, 305), t2=(215, 310), t3=(308, 359), t4=(435, 383), t5=(520, 340), f1=(300, 352), f2=(214, 306)),
    curl=dict(eLt=(82, 301), eRt=(204, 111), yL=(238, 322), yR=(287, 267), no=(297, 332), mo=(306, 344), t1=(130, 328), t2=(215, 348), t3=(300, 348), t4=(410, 350), t5=(522, 313), eRo=(262, 160), eLo=(133, 330), br=(172, 213)),
    quarter=dict(yL=(381, 109), yR=(443, 96), no=(441, 125), mo=(446, 143), mL=(397, 158), mR=(471, 138), cn=(450, 183), br=(385, 58), l2=(251, 214), l3=(275, 245), f1=(447, 355), f2=(415, 275), f3=(496, 267), kL=(340, 380), hrT=(470, 340), hrM=(474, 372), hrB=(455, 440)),
    walk=dict(yL=(512, 143), yR=(554, 139), no=(563, 175), mo=(540, 196), br=(510, 78), l3=(395, 276), f2=(430, 305), f3=(490, 288), kL=(400, 372)),
    stretch=dict(yL=(476, 272), yR=(529, 288), no=(507, 313), mo=(503, 330), br=(502, 212), l3=(317, 305), kL=(400, 395), f2=(422, 365)),
)
TAIL = dict(sit=[(424, 556), (478, 398), (446, 566)], half=[(470, 366), (548, 292), (452, 424)], lie=[(518, 240), (432, 372), (530, 300)], quarter=[(178, 278), (72, 81), (176, 341)], walk=[(196, 207), (28, 61), (166, 247)], stretch=[(145, 226), (90, 25), (114, 281)])   # upper root, tip, lower root
FACE = ("eLt", "eLi", "eRi", "eRt", "eRo", "eLo", "yL", "yR", "no", "mo", "mL", "mR", "br")
PAIRS = [("half", "sit"), ("half", "lie"), ("wake", "half"), ("curl", "wake"), ("sit", "quarter"), ("sit", "quarterL"), ("quarter", "walk"), ("walk", "stretch")]


def outline(a):
    """His outline in drawing px, clockwise."""
    n, l, st, _ = cv2.connectedComponentsWithStats((a > .5).astype("u1"), connectivity=8); m = (l == 1 + st[1:, 4].argmax()).astype("u1")
    c = max(cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)[0], key=len)[:, 0].astype("f8") / S
    return c if cv2.contourArea(c.astype("f4"), True) > 0 else c[::-1]


def between(line, a, b, n):
    """n points along a closed line from index a to index b."""
    seg = line[a:b + 1] if b >= a else np.vstack([line[a:], line[:b + 1]]); d = np.r_[0, np.cumsum(np.hypot(*np.diff(seg, axis=0).T))]; t = np.linspace(0, d[-1], n + 1)[:-1]
    return np.stack([np.interp(t, d, seg[:, 0]), np.interp(t, d, seg[:, 1])], 1)


def bend(src, dst, smooth=0.):
    """The smooth map that takes every point src to dst."""
    src, dst = np.asarray(src, "f8"), np.asarray(dst, "f8"); _, i = np.unique(np.round(src, 1), axis=0, return_index=True); f = RBFInterpolator(src[i] / 100, dst[i] - src[i], kernel="thin_plate_spline", smoothing=smooth)
    return lambda p: np.asarray(p, "f8") + f(np.asarray(p, "f8") / 100)


def space(name, p):
    floor, mid, k = KEYS[name]; p = np.asarray(p, "f8"); return np.stack([(p[..., 0] - mid) * k, (p[..., 1] - floor) * k], -1)


def from_picture(M):
    """The same map, but from pixels of the golden picture."""
    m = M.copy(); m[:, 2] -= M[:, 0] * KEYS["sit"][1] + M[:, 1] * KEYS["sit"][0]; return [round(float(v), 5) for v in m.ravel()]


def affine(src, dst):
    """Best map with turning, size and slant."""
    A = np.hstack([src, np.ones((len(src), 1))]); return np.linalg.lstsq(A, dst, rcond=None)[0].T


class Shape:
    """One pose: outline and marks in cat space."""
    def __init__(s, name, alpha, flip=False):
        s.name = name; s.flip = flip; line = space(name, outline(alpha)); s.rim = {}; marks = {n: space(name, np.array(p, "f8")) for n, p in RIM[name].items()}; s.inner = {n: space(name, np.array(p, "f8")) for n, p in IN[name].items()}
        if flip:
            swap = {"eLt": "eRt", "eLi": "eRi", "eLo": "eRo", "l1": "r1", "l2": "r2", "l3": "r3", "pLi": "pRi", "pLb": "pRb", "pLo": "pRo", "yL": "yR", "mL": "mR", "hlT": "hrT", "hlM": "hrM", "hlB": "hrB", "f2": "f3", "kL": "kR", "nF": "lF"}; swap |= {b: a for a, b in swap.items()}
            line = (line * [-1, 1])[::-1]; marks = {swap.get(n, n): p * [-1, 1] for n, p in reversed(marks.items())}; s.inner = {swap.get(n, n): p * [-1, 1] for n, p in s.inner.items()}
        s.line = line
        for n, p in marks.items():
            i = int(np.argmin(np.hypot(*(line - p).T))); s.rim[n] = i
            if np.hypot(*(line[i] - p)) > 9: print(f"  {name}: mark {n} is {np.hypot(*(line[i] - p)):.0f} px off his outline")
        order = [s.rim[n] for n in marks]; turns = sum(b < a for a, b in zip(order, order[1:] + order[:1]))
        if turns != 1: print(f"  {name}: marks out of order", [n for n, a, b in zip(marks, order, order[1:] + order[:1]) if b < a])

    def at(s, n): return s.line[s.rim[n]] if n in s.rim else s.inner[n]
    def moved(s, f):
        o = object.__new__(Shape); o.name, o.flip, o.rim = s.name, s.flip, s.rim; o.line = f(s.line); o.inner = {n: f(p[None])[0] for n, p in s.inner.items()}; return o


def matched(a, b, step=16., only=None):
    """The same points on both: along the outline between marks both have, and the marks inside."""
    names = [n for n in a.rim if n in b.rim and (only is None or n in only)]; P, Q = [], []
    for n, m in zip(names, names[1:] + names[:1]):
        # Only a part of him: leave out the way around the rest.
        if only is not None and (abs(only.index(m) - only.index(n)) != 1): P.append(a.at(n)[None]); Q.append(b.at(n)[None]); continue
        i, j, k, l = a.rim[n], a.rim[m], b.rim[n], b.rim[m]; L = max((j - i) % len(a.line), (l - k) % len(b.line)); num = max(1, int(round(L / 1.2 / step)))
        P.append(between(a.line, i, j, num)); Q.append(between(b.line, k, l, num))
    every = [n for n in {**a.rim, **a.inner} if (n in b.rim or n in b.inner) and not (n in a.rim and n in b.rim)]
    if only is not None: every = [n for n in every if n in only]
    P.append(np.array([a.at(n) for n in every]).reshape(-1, 2)); Q.append(np.array([b.at(n) for n in every]).reshape(-1, 2)); return np.vstack(P), np.vstack(Q)


def tail(name, alpha, flip=False):
    """Marks along his tail: root, tip, root, and along both sides."""
    line = space(name, outline(alpha)); m = [space(name, np.array(p, "f8")) for p in TAIL[name]]
    if flip: line = (line * [-1, 1])[::-1]; m = [p * [-1, 1] for p in m]
    i = [int(np.argmin(np.hypot(*(line - p).T))) for p in m]
    # Which way round: the long sides go from the root to the tip and back, not across the root.
    def side(a, b): return between(line, a, b, 9)
    fw = np.vstack([side(i[0], i[1]), side(i[1], i[2])]); L = lambda a, b: (b - a) % len(line)
    if L(i[0], i[1]) + L(i[1], i[2]) > len(line): fw = np.vstack([side(i[1], i[0])[::-1], side(i[2], i[1])[::-1]])
    return fw


# HIS DRAWINGS
def stored(name, make):
    f = f"{WORK}/key-{name}.npz"
    if not os.path.exists(f): np.savez(f, **{k: v.astype("f4") for k, v in make().items()})
    return dict(np.load(f))


CUT = dict(half=[(461, 363), (462.5, 380), (460, 400), (452.5, 418), (443.5, 428.5), (560, 446), (625, 370), (625, 270), (525, 270), (510, 350), (480, 361)],
           quarter=[(178.5, 277.5), (174, 292), (172, 306), (172.5, 322), (175.5, 342), (165, 362), (55, 350), (55, 45), (200, 45), (198, 200), (186, 240), (180, 262)])


def cut_tail(rgb, a, points, root):
    """Takes his tail off, and lets it go on a little behind him so that it can swing."""
    t = C.mask(points, a.shape, .35); ta = a * t; hid = C.mask(root, a.shape, .5); keep = cv2.erode((ta > .9).astype("u1"), np.ones((5, 5), "u1")); _, lab = cv2.distanceTransformWithLabels(1 - keep, cv2.DIST_L2, 5, labelType=cv2.DIST_LABEL_PIXEL)
    on = np.flatnonzero(keep); ix = np.zeros(lab.max() + 1, "i8"); ix[lab.ravel()[on]] = on; near = cv2.GaussianBlur(rgb.reshape(-1, 3)[ix[lab]].reshape(rgb.shape), (0, 0), 6)
    T = np.where(((ta < .9) & (hid > .02))[..., None], near, rgb); return dict(rgb=rgb, a=a * (1 - t), tail=T, tail_a=np.maximum(ta, hid), full=a * (1 - t))


def make_half():
    rgb, a = C.cutout("half"); rgb = C.gold(rgb.astype("f4"), (212, 140, 262, 180)); return cut_tail(rgb, a, CUT["half"], [(466, 366), (440, 372), (425, 395), (430, 420), (448, 428), (462, 400)])
def make_quarter():
    rgb, a = C.cutout("quarter"); rgb = C.gold(rgb.astype("f4"), (412, 100, 455, 130)); spot = C.mask([(407, 447), (418, 447), (419, 460), (408, 461)], a.shape, .4)[..., None]; rgb = rgb * (1 - spot) + np.array([1., .985, .98], "f4") * spot
    return cut_tail(rgb, a, CUT["quarter"], [(176, 276), (195, 285), (205, 310), (195, 335), (176, 343), (170, 310)])
def make_wake():
    rgb, a = C.cutout("wake", seeds=[(117, 365)]); rgb = C.gold(rgb.astype("f4"), (225, 155, 275, 205)); a = a * (1 - C.mask([(207, 72.5), (214, 71), (228, 69), (240, 64), (254, 60), (262, 56), (262, 20), (200, 20)], a.shape, .3)); return dict(rgb=rgb, a=a, full=a)
def make_curl(): z = np.load(WORK + "/curl.npz"); return dict(rgb=z["rgb"], a=z["a"], full=z["a"])
def without_front(rgb):
    """What is behind his tail while he is curled up: the white of his chest."""
    m = C.mask(FRONT["curl"], rgb.shape); m = cv2.erode(m, np.ones((13, 13), "u1")) * (np.arange(rgb.shape[0])[:, None] / S < 420) * ((np.arange(rgb.shape[1])[None] / S > 110) & (np.arange(rgb.shape[1])[None] / S < 520)); m = cv2.GaussianBlur(m, (0, 0), 1.5)[..., None]; return rgb * (1 - m) + np.array([1., .985, .97], "f4") * m
def make_lie(): z = np.load(WORK + "/lie.npz"); return dict(rgb=z["body"], a=z["body_a"], tail=z["tail"], tail_a=z["tail_a"], full=z["body_a"])
def make_stretch(): z = np.load(WORK + "/stretch.npz"); return dict(rgb=z["body"], a=z["body_a"], tail=z["tail"], tail_a=z["tail_a"], full=z["body_a"])
def make_walk():
    import walk
    z = np.load(WORK + "/walk.npz"); _, a = C.cutout("stand141", seeds=[(443, 425), (300, 410), (200, 420), (480, 430)]); return dict(rgb=z["body"], a=z["body_a"], tail=z["tail"], tail_a=z["tail_a"], hind_a=z["hind_a"], front_a=z["front_a"], shut=z["shut"], full=a * (1 - C.mask(walk.TAIL, a.shape, .4)))


HUMP = [(127, 307), (165, 262), (205, 222), (260, 200), (320, 188), (368, 168), (408, 145)]  # where the round of his back is hidden while his head is up


# While he is curled up his tail lies in front of his chin.
FRONT = dict(wake=[(90, 308), (128, 306), (160, 304.5), (190, 305.5), (215, 311), (240, 322), (262, 333), (285, 348), (308, 359), (340, 361), (372, 368), (405, 379), (435, 383), (470, 380), (500, 369), (516, 350), (522, 326), (560, 326), (600, 400), (600, 500), (60, 500)],
             curl=[(30, 296), (66, 283), (84, 303), (108, 318), (130, 328), (160, 337), (200, 344), (240, 347), (280, 345.5), (320, 350), (360, 352), (400, 350), (440, 343), (480, 328), (522, 314), (545, 287), (556, 268), (610, 290), (610, 480), (30, 480)])


def poses(p, sit):
    """Adds every pose and every bend between two of them to the pack `p`."""
    from pack import lines, loose
    layers, shapes, tails, points = {}, {}, {}, {}; info = p.info["keys"] = {}
    gold = Shape("sit", sit["a"]); shapes["sit"] = gold; tails["sit"] = tail("sit", sit["tail_a"]); points["sit"] = space("sit", sit["V"]); points["sit-tail"] = space("sit", sit["T"]); info["sit"] = {"size": 1}
    for name in ("half", "lie", "wake", "curl", "quarter", "walk", "stretch"):
        Z = layers[name] = stored(name, globals()[f"make_{name}"]); own = Shape(name, Z["full"]); M = affine(np.array([gold.at(n) for n in FACE if n in own.rim or n in own.inner]), np.array([own.at(n) for n in FACE if n in own.rim or n in own.inner])); entry = info[name] = {"size": KEYS[name][2]}; warp = None
        if name in ("half", "lie", "wake"):
            # The live face lies on this drawing, so its head gets exactly the outline of the golden one.
            goal = gold.moved(lambda q: q @ M[:, :2].T + M[:, 2]); head = ["l1", "eLo", "eLt", "eLi", "eRi", "eRt", "eRo", "r1", None, "yL", "yR", "no", "mo", "mL", "mR", "cn", "br"]; a, b = matched(own, goal, 12, head)
            names = [n for n in own.rim if n not in ("l1", "l2", "l3", "eLo", "eLt", "eLi", "eRi", "eRt", "eRo", "r1", "r2")]; still = [own.at(n) for n in own.inner if n in ("f1", "f2", "f3", "kR", "kL", "r3", "t1", "t2", "t3", "t4", "t5")]
            for n, m in zip(names, names[1:]): i, j = own.rim[n], own.rim[m]; still += list(between(own.line, i, j, max(1, int(((j - i) % len(own.line)) / 14))))
            still = np.array(still); warp = bend(np.vstack([a, still]), np.vstack([b, still]), .02); own = own.moved(warp)
        if name in ("half", "lie", "wake", "quarter", "curl"): entry["head"] = from_picture(M)
        if name == "quarter": other = Shape(name, Z["full"], True); entry["headL"] = from_picture(affine(np.array([gold.at(n) for n in FACE if n in other.rim or n in other.inner]), np.array([other.at(n) for n in FACE if n in other.rim or n in other.inner])))
        shapes[name] = own
        def add(layer, rgb, alpha, step):
            box = p.picture(layer, rgb, alpha); x0, y0, x1, y1 = box; V = p.mesh(layer, layer, alpha, lines((x0, x1, step)), lines((y0, y1, step))); at = space(name, V[:, :2]); at = warp(at) if warp and not layer.endswith("tail") else at; points[layer] = at; p.data(f"{layer}.at", at, "f32"); p.data(f"{layer}.edge", loose(alpha, V, 40), "f32")
        if "tail" in Z: add(f"{name}-tail", Z["tail"], Z["tail_a"], 9); tails[name] = tail(name, Z["tail_a"])
        if name == "walk":
            # The legs on the far side are the near ones again. `at` is where they walk; for the bends into other poses they are where the drawing has its far legs.
            for layer, alpha, walks, stands in (("walk-hind", Z["hind_a"], (27, -7), (135, -7)), ("walk-front", Z["front_a"], (33, -7), (55, -7))):
                add(layer, Z["rgb"], alpha, 9); near = points[layer]; at = near + np.array(walks) * KEYS["walk"][2]; points[layer] = near + np.array(stands) * KEYS["walk"][2]; p.data(f"{layer}.at", at, "f32")
            box = (484, 120, 564, 166); m = np.zeros(Z["a"].shape, "f4"); m[int(124 * S):int(162 * S), int(487 * S):int(561 * S)] = 1; p.picture("walkShut", Z["shut"], cv2.GaussianBlur(m, (0, 0), 1.5) * Z["a"], box)
        add(name, without_front(Z["rgb"]) if name == "curl" else Z["rgb"], Z["a"], 8)
        if name in FRONT: add(f"{name}-front", Z["rgb"], Z["a"] * C.mask(FRONT[name], Z["a"].shape, .3), 9)
    pairs = p.info["pairs"] = []
    for a, b in PAIRS:
        flip = b.endswith("L") and b != "L"; kb = b[:-1] if flip else b; A = shapes[a]; B = Shape(kb, layers[kb]["full"], True) if flip else shapes[kb]; mirror = np.array([-1, 1]) if flip else np.array([1, 1]); P, Q = matched(A, B)
        if (a, b) == ("curl", "wake"):
            # His head goes down in front of him: the round of his back behind it is hidden before that.
            P, Q = matched(A, B, only=["hrT", "bk", "hrM", "hrB", "b3", "b2", "b1", "hlB", "hlM", "hlT", None, "eLt", "eRt", "yL", "yR", "no", "mo", "t1", "t2", "t3", "t4", "t5"]); hump = between(A.line, A.rim["hlT"], A.rim["hrT"], 16); h = space("wake", np.array(HUMP, "f8")); d = np.r_[0, np.cumsum(np.hypot(*np.diff(h, axis=0).T))]; t = np.linspace(0, d[-1], 17)[:-1]; P0, Q0 = P, Q; under = {"eLt": (152, 150), "eRt": (288, 100)}
            for n, q in under.items(): i = int(np.argmin(np.hypot(*(P - A.at(n)).T))); Q = Q.copy(); Q[i] = space("wake", np.array(q, "f8"))  # his drawn ears stay under the live ones
            P = np.vstack([P, hump, [A.at("eRo"), A.at("eLo")]]); Q = np.vstack([Q, np.stack([np.interp(t, d, h[:, 0]), np.interp(t, d, h[:, 1])], 1), space("wake", np.array([(330, 135), (145, 215)], "f8"))])
        f, g = bend(P, Q, .01), bend(Q, P, .01) if (a, b) != ("curl", "wake") else bend(Q0, P0, .01); pairs.append([a, b])
        def both(la, lb, f, g):
            if la in points: p.data(f"{la}>{b}", f(points[la]), "f32")
            if lb in points: p.data(f"{b if flip else kb}{lb[len(kb):]}>{a}", g(points[lb] * mirror), "f32")
        both(a, kb, f, g)
        for extra in ("-hind", "-front"):  # his far legs, or the tail in front of him
            if (a, b) == ("curl", "wake") and extra == "-front": P, Q = matched(A, B, only=["hrT", "bk", "hrM", "hrB", "b3", "b2", "b1", "hlB", "hlM", "hlT", None, "t1", "t2", "t3", "t4", "t5"]); both(a + extra, kb + extra, bend(P, Q, .01), bend(Q, P, .01))
            else: both(a + extra, kb + extra, f, g)
        if a in tails and kb in tails: tb = tail(kb, layers[kb]["tail_a"], True) if flip else tails[kb]; both(a + "-tail", kb + "-tail", bend(tails[a], tb, .05), bend(tb, tails[a], .05))
        # How badly the bend folds, halfway.
        tri = np.frombuffer(bytes(p.blob), "<u2", p.info["data"][f"{a}" + ".tri" if a != "sit" else "body.tri"]["n"], p.info["data"][f"{a}" + ".tri" if a != "sit" else "body.tri"]["at"]).reshape(-1, 3); X = points[a]; H = (X + f(X)) / 2; area = lambda V: np.cross(V[tri[:, 1]] - V[tri[:, 0]], V[tri[:, 2]] - V[tri[:, 0]]); print(f"  {a} > {b}: {len(P)} points, {100 * np.mean(area(H) * area(X) < 0):.1f}% folded halfway")
