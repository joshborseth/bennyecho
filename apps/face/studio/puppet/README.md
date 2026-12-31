# Benny, moving

Benny is one drawing that Josh approved, the golden picture. This folder makes that drawing move: it is cut into layers,
bent and uncovered, never redrawn, so he always looks like it. Sitting still he differs from it by about 1 step of 255.

**The drawings are not in this repository**, because they show the real Benny: they stay on Josh's own machines.
Without them the code can be read but not run.

```sh
export BENNY_ART=...    # the drawings: golden4.png, shut4.png, happy4.png ... (four times 512 x 640 or 640 x 512)
export BENNY_WORK=...   # everything made from them, about 1 GB
export OMP_NUM_THREADS=1
python parts.py                               # once: takes the golden picture apart, 20 seconds
python wave.py; python lie.py; python curl.py; python stretch.py; python walk.py   # once: cut the other poses out
python pack.py ../../public/benny             # packs all poses for the page, 15 seconds
```

The page bends the drawings itself, 60 times a second, and gets them from `pack.py`.

`pack.py` writes one picture per layer and the points of each mesh. `keys.py` adds the seven other poses, and works out for each
two neighbours how the one becomes the other: marks on both drawings (nose, ears, paws, hips) are matched, and everything between
follows. After changing how a pose is cut out, delete its `key-<pose>.npz` in `BENNY_WORK`. How the page moves him is in
[docs/ARCHITECTURE.md](../../../../docs/ARCHITECTURE.md). To film him, use `scripts/scene.ts` in `apps/face`, which films the real page.

Needs Python with numpy, scipy, opencv and pillow. Left unset, the two folders are `art/` and `work/` here, which git ignores.

| File | Does |
| --- | --- |
| `parts.py` | takes the golden picture and its expressions apart: iris, white of the eye, lids, mouth, tail |
| `puppet.py` | him sitting: looks, blinks, smiles, talks, turns and tilts his head, moves ears, fur and tail |
| `wave.py`, `lie.py`, `curl.py`, `stretch.py`, `walk.py` | the other poses, each cut from its own drawing |
| `pack.py`, `keys.py` | everything the page needs, see above |
| `core.py` | cutting out, bending and laying down, shared by those |
| `compare.py`, `grid.py` | his expressions beside the golden picture, and a grid for reading places off a drawing |
| `draw/` | the prompts and the script that made the other drawings from the golden one |

Things that matter:

- **A new pose** is an edit of the golden picture ("keep this exact cat ... new pose ..."), then cut and bent like the others.
  Edits that keep the pose stay aligned with the original to a fraction of a pixel, so lids and mouths can be swapped in.
- **Changing pose:** a plain cross-fade shows two cats. On the page both drawings are bent to one shape first, and then one takes over.

`draw/draw.sh` uses [stable-diffusion.cpp](https://github.com/leejet/stable-diffusion.cpp) with these in `BENNY_SD/models`:
`flux-2-klein-4b-Q6_K.gguf` (unsloth/FLUX.2-klein-4B-GGUF), `Qwen3-4B-Q4_K_M.gguf` (unsloth/Qwen3-4B-GGUF),
`full_encoder_small_decoder.safetensors` (black-forest-labs/FLUX.2-small-decoder) and `RealESRGAN_x4plus_anime_6B.pth` (xinntao/Real-ESRGAN).
