# Benny's studio

**Not in use any more.** Josh chose a drawing over this 3D cat: he is now made in [`puppet/`](puppet/README.md).
This stays for the record.

Builds Benny, Josh's cat, as a 3D character in Blender and renders him with a transparent background.
No model, photo or render is kept in this repository: Benny's photos stay on Josh's own machines.

**Starting point:** "kitten" from BlenderKit, asset `67f55944-a088-48de-8a60-6132547cbf75`, free, royalty-free licence.
Its skin, rig, eyes and teeth are kept. Proportions, pose, coat, colours, eye materials and light are ours.

| Step | Runs in | Does |
| --- | --- | --- |
| `fetch.py kitten.blend` | Python | downloads the kitten |
| `extract.py` | Blender 3.6 | writes it as numbers (`kit.npz`, `rig.blend`); 4.5 crashes on the original because of stale vertex weights |
| `export.py` | Blender 4.5 | warps it to an adult (`cat.py`), lays it down (`pose.py`), writes `skin.npz` |
| `groom.py` | Python with numpy, scipy, pillow | grows about 400,000 hairs and colours them (`paint.py`), writes `groom.npz` |
| `shoot.py` | Blender 4.5 | eyes, light, camera, render |

```sh
G=scripts/render-guard.sh        # every Blender start goes through the guard
$G run blender36 -b -Y kitten.blend -P extract.py -- BUILD
$G run blender45 -b -Y -P export.py -- BUILD
CAP_MB=3000 $G run python groom.py BUILD PHOTOS CUTOUTS   # about 1.1 GB. After changing a formula, first try it with --n 2000
$G run blender45 -b -Y -P shoot.py -- BUILD out/benny --views wide --scale 100 --samples 128   # also: face, front. One view per run: about 4.5 GB
```

`PHOTOS` holds `face-front.jpg` and `three-quarter.jpg`, `CUTOUTS` holds `dark.png` (the second one cut out, used only as a mask).
`marks.py` has the same places on the kitten and in both photos, both cameras, and how far his face differs from the kitten's.
Those cameras and moves came out of one joint fit of all places in both photos; to change them, fit again or edit the numbers.

- Shape: `cat.py: bend()` moves the landmarks to where the photos put them.
- View: `pose.py` uses the camera of the three-quarter photo, so a render can be laid over that photo directly.
  `--views front` uses the camera of the straight-on photo, to check that he is not only right from one side.
- Colour: each hair takes the colour of the place it lies on. The front photo (white light) sets the colours, the warm one follows it.

Things that matter:

- Shape is in `cat.py: grow_up()`. One warp moves skin, bones, eyes and teeth together, so the rig keeps working.
- Colours and places on the coat are given in his standing pose, hair is grown in the lying pose and tied to the skin.
  `shoot.py: dress()` puts it back on the skin wherever the rig is.
- Same Blender version (4.5.18) on every machine that renders frames of the same clip.
