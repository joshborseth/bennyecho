"""Benny's rest pose: lying down, paws out in front, head up, seen by the camera that took the three-quarter photo."""
import math

import numpy as np

from marks import HEAD, SIDE_CAM

FLOOR = -0.040
VIEW, UP = 52, 8  # degrees: between where his body points and the camera, and how far the camera looks down
PHOTO = 0.615  # screen pixels per photo pixel
AT = (808.5, 270.4)  # where the middle of his head falls on the 1280 x 800 screen


def _turn(a, b, c):
    ca, sa, cb, sb, cc, sc = math.cos(a), math.sin(a), math.cos(b), math.sin(b), math.cos(c), math.sin(c)
    x = np.array([[1, 0, 0], [0, ca, -sa], [0, sa, ca]])
    y = np.array([[cb, 0, sb], [0, 1, 0], [-sb, 0, cb]])
    z = np.array([[cc, -sc, 0], [sc, cc, 0], [0, 0, 1]])
    return z @ y @ x


def room_camera():
    """Camera axes (right, up, back) in the room, as columns."""
    a, u = math.radians(VIEW), math.radians(UP)
    back = np.array([math.sin(a) * math.cos(u), -math.cos(a) * math.cos(u), math.sin(u)])
    right = np.cross([0, 0, 1], back)
    right /= np.linalg.norm(right)
    return np.stack([right, np.cross(back, right), back], 1)


# His head as that camera saw it: camera axes (right, down, away) from his own axes.
SEEN = _turn(*SIDE_CAM[:3]) @ np.array([[1, 0, 0], [0, 0, -1], [0, 1, 0]])
HEAD_TURN = room_camera() @ np.diag([1, -1, -1]) @ SEEN


def rest(c):
    c.shift("hips main", z=-0.091)
    c.turn("chest.001", x=-18, z=4)
    c.turn("neck", x=-22, z=8)
    c.look(HEAD_TURN)
    c.shift("eyes_track", x=0.022, z=-0.002)
    lids(c, 0.10)
    c.turn("jaw", x=-1.0)
    c.shift("paw_f.L", x=0.0106, y=-0.010, z=0.017)
    c.turn("paw_f.L", z=34)
    c.shift("paw_f.R", x=0.081, y=-0.032, z=0.017)
    c.turn("paw_f.R", z=30)
    for s, k in (("L", 1), ("R", -1)):
        c.shift(f"paw_f.{s}.001", x=0.022 * k, y=-0.012)
        c.turn(f"paw_f.{s}.001", z=12 * k)
    c.turn("tail.004", x=-14, z=20)


def lids(c, shut, side="LR"):
    """0 wide open, 1 closed. The upper lid does most of the way."""
    for s in side:
        c.turn(f"eye.{s}.001", x=38 * shut)
        c.turn(f"eye.{s}.002", x=-14 * shut)


def camera(c, cam, shot=SIDE_CAM, zoom=PHOTO, at=AT, size=(1280, 800)):
    """The camera of one of the photos (marks.py): his head at `at`, `zoom` pixels per photo pixel."""
    from mathutils import Matrix, Vector
    head = Vector(c.head(HEAD)[1])
    W = Matrix((HEAD_TURN @ (_turn(*shot[:3]) @ np.array([[1, 0, 0], [0, 0, -1], [0, 1, 0]])).T @ np.diag([1, -1, -1])).tolist())
    cam.data.clip_start = 0.01
    cam.data.sensor_fit = "HORIZONTAL"
    cam.data.lens = shot[6] * zoom / size[0] * 36
    cam.data.shift_x, cam.data.shift_y = (size[0] / 2 - at[0]) / size[0], (at[1] - size[1] / 2) / size[0]
    cam.rotation_euler = W.to_euler()
    cam.location = head + W @ Vector((0, 0, shot[5]))
