"""pack.py OUT_DIR   Takes Benny's cut drawings (parts.npz, wave.npz, ...) and packs them for the page: one picture per layer, and one mesh per layer.

The page bends them live, see src/benny/gold.ts and keys.ts. OUT_DIR is apps/face/public/benny, which git ignores: the drawings stay private.
Coordinates are pixels of the drawing he comes from ("drawing px"); the pictures have S of them per pixel."""
import json, os, sys
import cv2, numpy as np
from PIL import Image
from where import ART, WORK

S = 2  # picture px per drawing px in the masters


class Pack:
    def __init__(s, out):
        s.out = out; s.info = {"scale": S, "layers": {}, "data": {}}; s.blob = bytearray(); os.makedirs(out, exist_ok=True)

    def data(s, name, a, kind):
        a = np.ascontiguousarray(a, {"f32": "<f4", "u16": "<u2", "i8": "i1"}[kind])
        while len(s.blob) % 4: s.blob.append(0)
        s.info["data"][name] = {"at": len(s.blob), "n": int(a.size), "kind": kind}; s.blob += a.tobytes()

    def picture(s, name, rgb, alpha, box=None, pad=3):
        """Saves a layer cut to what is visible. rgb is blue-green-red 0..1. Returns its box in drawing px."""
        h, w = alpha.shape
        if box is None:
            ys, xs = np.where(alpha > .004); box = (max(0, xs.min() - pad), max(0, ys.min() - pad), min(w, xs.max() + 1 + pad), min(h, ys.max() + 1 + pad))
        else: box = tuple(int(round(v * S)) for v in box)
        x0, y0, x1, y1 = box; c = rgb[y0:y1, x0:x1]; a = alpha[y0:y1, x0:x1]
        im = np.dstack([c[..., ::-1], a]); im = (np.clip(im, 0, 1) * 255 + .5).astype("u1"); im[im[..., 3] == 0] = 0
        Image.fromarray(im, "RGBA").save(f"{s.out}/{name}.webp", lossless=True, quality=80, method=4)
        box = [x0 / S, y0 / S, x1 / S, y1 / S]; s.info["layers"][name] = {"file": f"{name}.webp", "box": box}; return box

    def mesh(s, name, layer, alpha, xs, ys, warp=None, extra=None):
        """A grid over the layer, only where there is something to see. warp(x, y) may move grid points onto a line of the drawing."""
        gx, gy = np.meshgrid(np.asarray(xs, "f8"), np.asarray(ys, "f8"))
        if warp: gx, gy = warp(gx, gy)
        seen = cv2.dilate((alpha > .004).astype("u1"), np.ones((5, 5), "u1")); acc = cv2.integral(seen); H, W = alpha.shape; n, m = gx.shape; quads = []
        for j in range(n - 1):
            for i in range(m - 1):
                X = gx[j:j + 2, i:i + 2]; Y = gy[j:j + 2, i:i + 2]
                a, b = [int(np.clip(np.floor(v * S), 0, W)) for v in (X.min(), X.max() + .5)]; c, d = [int(np.clip(np.floor(v * S), 0, H)) for v in (Y.min(), Y.max() + .5)]
                if acc[d, b] - acc[c, b] - acc[d, a] + acc[c, a] > 0: quads.append((j, i))
        used = {}; V = []; T = []; cut = extra or {}
        def vert(j, i, low):
            k = (j, i, low and j == cut.get("row") and cut["from"] < i < cut["to"])
            if k not in used: used[k] = len(V); V.append((gx[j, i], gy[j, i], 0 if "row" not in cut else (1 if k[2] or j > cut["row"] else -1)))
            return used[k]
        for j, i in quads:
            low = j >= cut.get("row", 1 << 30); a, b, c, d = vert(j, i, low), vert(j, i + 1, low), vert(j + 1, i, False), vert(j + 1, i + 1, False)
            T += [a, b, c, b, d, c] if (i + j) % 2 else [a, b, d, a, d, c]
        V = np.array(V, "f4"); s.data(f"{name}.xy", V[:, :2], "f32"); s.data(f"{name}.tri", np.array(T), "u16")
        if "row" in cut: s.data(f"{name}.side", V[:, 2], "i8")
        s.info.setdefault("meshes", {})[name] = {"layer": layer, "points": len(V)}; assert len(V) < 65536; return V

    def close(s):
        open(f"{s.out}/puppet.bin", "wb").write(bytes(s.blob)); json.dump(s.info, open(f"{s.out}/puppet.json", "w"), separators=(",", ":"))
        size = sum(os.path.getsize(f"{s.out}/{f}") for f in os.listdir(s.out)); print(f"{s.out}: {len(s.info['layers'])} pictures, {size / 1e6:.1f} MB", {k: v["points"] for k, v in s.info["meshes"].items()})


def load(name): return {k: v for k, v in np.load(f"{WORK}/{name}.npz").items()}
def polygon(points, shape, soft=.3):
    m = np.zeros(shape[:2], "u1"); cv2.fillPoly(m, [np.round(np.array(points, "f8") * S * 16).astype("i4")], 255, cv2.LINE_AA, 4); return cv2.GaussianBlur(m.astype("f4") / 255, (0, 0), soft * S)
def drawing(name, w, h): return cv2.resize(cv2.imread(f"{ART}/{name}4.png"), (w * S, h * S), interpolation=cv2.INTER_AREA).astype("f4") / 255
def lines(*parts):
    """Grid lines from (from, to, step) pieces."""
    out = [parts[0][0]]
    for a, b, st in parts: n = max(1, round((b - a) / st)); out += list(a + (b - a) * np.arange(1, n + 1) / n)
    return np.array(out)
def loose(alpha, V, reach):
    """How far each point is from the edge of the layer, 1 at the edge and 0 from `reach` px inwards."""
    d = cv2.distanceTransform((alpha > .5).astype("u1"), cv2.DIST_L2, 5) / S; x = np.clip((V[:, 0] * S).round().astype(int), 0, alpha.shape[1] - 1); y = np.clip((V[:, 1] * S).round().astype(int), 0, alpha.shape[0] - 1)
    return np.clip(1 - d[y, x] / reach, 0, 1)


# The forearm of the drawing where he holds a paw to his chin.
THINK = [(252.5,287.5),(248,281),(245.2,273),(246.5,264),(248.5,257),(247,249),(245.7,238),(247.5,228),(251.5,219.5),(257.5,213.8),(264,211.2),(270.5,211),(275,208),(281,204),(288,201.3),(295,200.6),(301,202.5),(306,207),(309,211),(311,211.5),(314,207),(321,206.2),(328,207.2),(335,211),(341,217),(346,225),(349.5,234),(351,244),(353,254),(357,264.5),(362,272.5),(367,276),(372.5,276),(372,281),(376.5,284.5),(383,293),(390,300),(397,306),(403,309.5),(410,310.6),(416.5,310.8),(414.5,316.5),(412,319.5),(418.5,321.5),(411.5,322.2),(417,329),(421,336),(427.5,347.5),(423,346.8),(425.5,358),(428.5,373.5),(425,373.5),(425.5,385),(423.8,395),(422.5,404),(420.5,412),(415,416),(413,421.5),(409.5,430),(406.5,436.5),(401,434.5),(398.5,438),(393,436.2),(385,436.3),(378,434),(374,436.2),(366,431),(360,428.5),(353,421),(348,418.5),(344,412),(341,416.5),(335,407),(330,395),(327.5,399),(325.5,392),(324,381),(321.5,369),(319,357),(316.5,347),(312.5,338),(306.5,328),(303.5,324),(299,326.5),(299.5,321),(294,316.5),(300.5,313.5),(297,307),(290,301),(281,295),(273,291.5),(270,289.5),(264,290.8),(257,290.2)]

# The same for his other arm, and the front leg it replaces.
LEFT = [(24.5,273),(27,264),(31,257),(37,253.5),(39,246),(43.5,240),(50,237),(50,233.5),(55,235.5),(62,233.6),(70,236),(76,238),(83,243),(89,250),(94,257.5),(101,261),(107,265),(111,271),(113,279),(112,283),(114,291),(118,300),(124,310),(130,319),(137,329),(142,340),(146,349),(150,351),(147,357),(149.5,367),(154,371),(160.5,372),(159,382),(153,395),(146,406),(138,416),(130,425),(126,431),(120,434.5),(113,438.5),(106,434),(101.5,442),(99,436),(92,431),(84,421),(73,405),(66.5,391),(63.5,375),(62.8,355),(63.8,341),(62.5,331),(60,322),(55,313),(47,303),(41,297.5),(36,296),(29,288),(25.5,279)]
LEFT_LEG = [(131,466),(140,471.5),(150,477),(160,481),(166,482.5),(172,491),(177,501),(184,512),(194,522.5),(204,531.5),(213,538.5),(221,547),(229,556),(232.5,561),(236,575),(241,590),(241.5,600),(237,608),(231,612.5),(215,615.7),(200,617),(185,615.5),(171,613),(164,607),(160.5,597),(161,588),(165,579.5),(168.5,577),(168.5,570),(164.5,561),(158.5,550),(148.5,535),(138.5,520),(128.5,504),(125.5,497),(127,489),(129.5,477)]


def pink(img, box):
    """The pads of this paw were drawn brownish; the other paws have pink ones."""
    x0, y0, x1, y1 = [int(v * S) for v in box]; r = img[y0:y1, x0:x1]; h = cv2.cvtColor(r, cv2.COLOR_BGR2HSV); m = ((h[..., 0] > 4) & (h[..., 0] < 34) & (h[..., 1] > .12) & (h[..., 2] > .5)).astype("f4"); m = cv2.GaussianBlur(cv2.morphologyEx(m, cv2.MORPH_OPEN, np.ones((3, 3), "u1")), (0, 0), .9)[..., None]
    lum = (r @ np.array([.114, .587, .299], "f4"))[..., None]; to = np.clip(np.array([.62, .50, .985], "f4") * (.55 + .6 * lum), 0, 1); out = img.copy(); out[y0:y1, x0:x1] = r * (1 - m) + to * m; return out


def forearm(W):
    """One raised arm from two drawings: the striped forearm of one (it matches his legs) and the clean paw with pink pads of the other. Returns the arm on the left of the picture and its outline."""
    left = drawing("left", 512, 640); H, WW = left.shape[:2]; arm, aa = W["arm"].astype("f4"), W["arm_a"].astype("f4")
    # The white glove of the paw down to where its fur ends in points, in pixels of its own drawing.
    glove = polygon([(300, 180), (480, 180), (480, 296), (434.4, 310), (426.6, 329), (421.9, 332), (418.8, 337), (410.9, 335.6), (406.9, 348), (400, 337), (392.2, 332.5), (389, 327.8), (384.4, 323), (378.8, 318.4), (376.6, 311), (371.3, 302.8), (370, 279), (300, 279)], left.shape, .15) * aa
    # Mirrored, turned a little, and set on the wrist of the other drawing.
    t = np.radians(-9); k = .97; c, n = np.cos(t) * k, np.sin(t) * k; wx, wy, tx, ty = 404 * S, 322 * S, 97.5 * S, 321 * S
    m = np.float32([[-c, -n, tx + c * wx + n * wy], [-n, c, ty + n * wx - c * wy]])
    paw = cv2.warpAffine(arm, m, (WW, H), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE); pa = np.clip(cv2.warpAffine(glove, m, (WW, H), flags=cv2.INTER_LINEAR), 0, 1)
    own = polygon(LEFT, left.shape, .25) * polygon([(0, 322), (62, 318), (78, 306), (118, 296), (150, 300), (260, 330), (260, 500), (0, 500)], left.shape, .2)
    a = pa + own * (1 - pa); rgb = (paw * pa[..., None] + left * (own * (1 - pa))[..., None]) / np.maximum(a, 1e-3)[..., None]; return rgb, a


def plume(c, a):
    """His tail while he sits is drawn only where it shows behind him. The hidden side gets the fur of the side we see, so it can swing out."""
    H, W = a.shape; ys = np.arange(H) / S; mid = np.interp(ys, [340, 357, 392, 413, 450, 485, 511, 545, 566], [449, 449, 451, 452, 455, 457, 457, 452, 446])  # what lies left of this line is made
    Y, X = np.mgrid[0:H, 0:W].astype("f4"); m = (mid * S)[:, None]; left = np.clip((m - X) / (2 * S), 0, 1); src = (2 * m - X + 0 * Y).astype("f4")
    # The mirrored fur sits a little lower and is a little narrower, so it does not look mirrored.
    src = m + (m - X) * np.interp(Y, [430 * S, 545 * S], [1.12, .42]).astype('f4'); low = Y - 7 * S * np.clip((m - X) / (30 * S), 0, 1); mc = cv2.remap(c.astype("f4"), src.astype("f4"), low.astype("f4"), cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE); ma = cv2.remap(a.astype("f4"), src.astype("f4"), low.astype("f4"), cv2.INTER_LINEAR)
    left = left.astype("f4"); return mc * left[..., None] + c * (1 - left[..., None]), ma * left + a * (1 - left)


def sitting(p):
    Z, W = load("parts"), load("wave"); H, WW = Z["body_a"].shape
    lip = Z["UG"]  # the line where his lips meet, for every picture column
    p.picture("body", Z["body"], Z["body_a"]); golden = cv2.resize(cv2.imread(f"{ART}/golden4.png"), (WW, H), interpolation=cv2.INTER_AREA).astype("f4") / 255
    shown = Z["tail_a"] * (Z["tail_a"] > 0); T, ta = plume(Z["tail"].astype("f4"), shown); p.picture("tail", T, ta)

    # The body: a fine grid on the face, and one grid row laid exactly along his lips, where the mouth opens.
    xs = lines((20, 128, 9), (128, 344, 4), (344, 480, 9)); ys = lines((8, 120, 7), (120, 300, 4), (300, 340, 6.5), (340, 624, 9)); row = int(np.argmin(np.abs(ys - 252)))
    def warp(x, y):
        c = np.interp(x[0], np.arange(WW) / S, lip); c = np.interp(x[0], [150, 172, 300, 322], [252, np.interp(172, np.arange(WW) / S, lip), np.interp(300, np.arange(WW) / S, lip), 252]) * ((x[0] < 172) | (x[0] > 300)) + c * ((x[0] >= 172) & (x[0] <= 300))
        c = np.where((x[0] < 150) | (x[0] > 322), ys[row], c); d = c - ys[row]; k = np.clip(1 - np.abs(y - ys[row]) / 46, 0, 1); return x, y + d[None] * k
    V = p.mesh("body", "body", Z["body_a"], xs, ys, warp, dict(row=row, **{"from": int(np.argmin(np.abs(xs - 176))), "to": int(np.argmin(np.abs(xs - 294)))}))
    p.data("body.edge", loose(Z["body_a"], V, 46), "f32"); sit = {"a": Z["body_a"], "V": V[:, :2], "tail_a": Z["tail_a"]}
    V = p.mesh("tail", "tail", ta, lines((388, 508, 8)), lines((340, 566, 8)))
    sit["T"] = V[:, :2]; p.info["lip"] = [round(float(v), 2) for v in np.interp(np.arange(160, 316, 2), np.arange(WW) / S, lip)]; p.info["lipFrom"] = 160; p.info["lipStep"] = 2

    # Eyes: the white, the iris on its own, and the skin that comes when the lids close.
    eyes = {}
    for e, box in dict(L=(130, 138, 216, 216), R=(238, 122, 330, 200)).items():
        x0, y0, x1, y1 = box; g = lambda k: Z[f"{e}_{k}"]; one = np.ones((H, WW), "f4"); p.picture(f"white{e}", g("white"), one, box); cx, cy, ax, ay = {"L": (181.7, 175, 17, 24.5), "R": (273.5, 160, 17, 24.5)}[e]
        y, x = np.mgrid[0:H, 0:WW] / S; r = np.hypot((x - cx) / ax, (y - cy) / ay); I = g("iris").copy(); lum = I.min(2)
        # The light in his eye becomes its own picture, so that it stays put while the eye turns.
        spot = ((lum > .62) & (r < .93)).astype("u1"); spot = cv2.dilate(spot, np.ones((5, 5), "u1")); fill = cv2.inpaint((I * 255).clip(0, 255).astype("u1"), cv2.dilate(spot, np.ones((3, 3), "u1")), 5, cv2.INPAINT_TELEA).astype("f4") / 255; sa = cv2.GaussianBlur(spot.astype("f4"), (0, 0), 1.0)
        p.picture(f"iris{e}", np.where(spot[..., None] > 0, fill, I), g("disc"), box); p.picture(f"light{e}", I, np.clip((lum - .35) / .4, 0, 1) * sa * g("disc"), box)
        for k in ("shut", "happy"): p.picture(f"{k}{e}", Z[f"skin_{k}"], one, box)
        # For the shader: where the skin may change (red) and where his open lashes are (green).
        m = np.dstack([0 * one, g("gone"), g("zone")]); p.picture(f"zone{e}", m, one, box)
        eyes[e] = {"iris": [cx, cy, ax, ay], "box": list(box), **{k: [[round(float(a), 2), round(float(b), 2)] for a, b in g(k)[::2].tolist() + [g(k)[-1].tolist()]] for k in ("up_out", "up_in", "lo_in", "lo_out", "sh_top", "sh_bot", "ha_top", "ha_bot")}}
    p.info["eyes"] = eyes

    # The inside of his mouth, from the drawing with the open mouth. What belongs to the jaw is one piece, the upper fangs are another.
    O = Z["open"]; x = np.arange(WW) / S; UO, LO = Z["UO"], Z["LO"]; y = np.arange(H)[:, None] / S; inside = np.clip((y - UO[None]) * S + .5, 0, 1) * np.clip((LO[None] + 1.4 - y) * S, 0, 1) * ((x > 181) & (x < 289))[None]
    gray = O.min(2); teeth = np.zeros((H, WW), "u1")
    for pts in ([(192, 247), (212, 243), (213, 262), (200, 266), (192, 258)], [(252, 240), (270, 240), (270, 262), (254, 264)]): cv2.fillPoly(teeth, [np.round(np.array(pts) * S).astype("i4")], 1)
    white = ((gray > .42) & (teeth > 0) & (inside > .5)).astype("u1"); n, l, st, _ = cv2.connectedComponentsWithStats(white, connectivity=8); white = np.isin(l, [i for i in range(1, n) if st[i, 4] > 12]).astype("u1"); wide = cv2.dilate(white, np.ones((7, 7), "u1"))
    jaw = cv2.inpaint((O * 255).astype("u1"), cv2.dilate(wide, np.ones((3, 3), "u1")), 4, cv2.INPAINT_TELEA).astype("f4") / 255
    p.picture("jaw", jaw, inside.astype("f4"), (178, 234, 292, 302)); p.picture("fangs", O, cv2.GaussianBlur(cv2.dilate(white, np.ones((3, 3), "u1")).astype("f4"), (0, 0), .7) * (inside > .3), (186, 236, 276, 270))
    UR, LR = Z["UR"], Z["LR"]; ring = np.clip((y - UR[None] + 1) * S, 0, 1) * np.clip((LR[None] + 1.2 - y) * S, 0, 1) * ((x > 223.2) & (x < 249.8))[None]; p.picture("round", Z["oh"], ring.astype("f4"), (220, 234, 253, 268))
    p.info["round"] = {"up": [round(float(v), 2) for v in np.interp(np.arange(222, 252, 1), x, UR)], "low": [round(float(v), 2) for v in np.interp(np.arange(222, 252, 1), x, LR)]}
    p.info["open"] = {"up": [round(float(v), 2) for v in np.interp(np.arange(160, 316, 2), x, UO)], "low": [round(float(v), 2) for v in np.interp(np.arange(160, 316, 2), x, LO)]}

    # His right-hand leg on its own, what is behind it, and the raised arm.
    p.picture("behind", W["rgb"], W["a"] * W["sw"]); p.picture("leg", W["leg"], W["leg_a"]);
    p.mesh("behind", "behind", W["a"] * W["sw"], lines((280, 440, 9)), lines((432, 636, 9))); p.mesh("leg", "leg", W["leg_a"], lines((280, 400, 7)), lines((450, 630, 7)))
    # His other arm. Behind that leg is the same as behind the right one, mirrored; the paw a little wider, so that it hides the one that went up.
    legs = polygon(LEFT_LEG, golden.shape, .2); m = np.float32([[-1, 0, 524 * S], [0, 1, 0]]); N = cv2.warpAffine(np.where(W["sw"][..., None] > .5, W["rgb"], golden), m, (WW, H), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE); na = cv2.warpAffine(np.where(W["sw"] > .5, W["a"], Z["body_a"]).astype("f4"), m, (WW, H), flags=cv2.INTER_LINEAR)
    Y, X = np.mgrid[0:H, 0:WW].astype("f4"); low = np.clip((Y / S - 562) / 20, 0, 1); sx = X * (1 - low) + low * np.interp(X / S, [120, 162, 242, 270], [120, 165, 227.5, 270]).astype("f4") * S; N = cv2.remap(N.astype("f4"), sx.astype("f4"), Y, cv2.INTER_LINEAR); na = cv2.remap(na, sx.astype("f4"), Y, cv2.INTER_LINEAR)
    hole = np.clip(cv2.GaussianBlur(cv2.dilate(legs, np.ones((5, 5))), (0, 0), .8) * 1.3, 0, 1); box = p.picture("holeL", N * 0 + 1, hole); p.picture("behindL", N, hole * na, box)
    p.mesh("behindL", "behindL", hole, lines((120, 246, 8)), lines((458, 622, 8))); p.picture("legL", Z["body"], legs * Z["body_a"]); p.mesh("legL", "legL", legs, lines((120, 246, 7)), lines((458, 622, 7)))
    c, a = forearm(W); p.picture("left", c, a); p.mesh("left", "left", a, lines((14, 168, 7)), lines((210, 446, 7)))
    # The arm on the right is the same one, mirrored around its elbow.
    m = np.float32([[-1, 0, 482 * S], [0, 1, -24 * S]]); c = cv2.warpAffine(c.astype("f4"), m, (WW, H), borderMode=cv2.BORDER_REPLICATE); a = cv2.warpAffine(a.astype("f4"), m, (WW, H)); p.picture("arm", c, a); p.mesh("arm", "arm", a, lines((314, 468, 7)), lines((186, 422, 7)))
    think = pink(drawing("think", 512, 640), (246, 215, 342, 290)); mask = polygon(THINK, think.shape, .25); p.picture("think", think, mask); p.mesh("think", "think", mask, lines((238, 436, 7)), lines((194, 446, 7))); return sit


if __name__ == "__main__":
    import keys
    p = Pack(sys.argv[1]); sit = sitting(p); keys.poses(p, sit); p.close()