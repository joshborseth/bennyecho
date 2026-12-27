#!/bin/bash
# draw.sh [NAME ...]   makes the drawings in jobs.txt that are not there yet, on this machine only; nothing is uploaded.
# A job is: name|seed|size|prompt|picture it starts from. Each becomes BENNY_ART/NAME.png and, four times larger, NAME4.png.
# BENNY_ART holds golden.png and golden4.png. BENNY_SD holds sd-cli (stable-diffusion.cpp) and models/ (see the README).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
: "${BENNY_ART:?Say where the drawings are}" "${BENNY_SD:?Say where sd-cli and models/ are}"
export LD_LIBRARY_PATH=$BENNY_SD:${LD_LIBRARY_PATH:-}
umask 077
guard() { CAP_MB="${CAP_MB:-9000}" WAIT="${WAIT:-3000}" "$here/../../../../../scripts/render-guard.sh" run "$BENNY_SD/sd-cli" "$@"; }
while IFS='|' read -r name seed size prompt from <&3; do
  [[ $# -eq 0 || " $* " == *" $name "* ]] || continue
  if [[ ! -s $BENNY_ART/$name.png ]]; then
    guard --diffusion-model "$BENNY_SD/models/flux-2-klein-4b-Q6_K.gguf" --llm "$BENNY_SD/models/Qwen3-4B-Q4_K_M.gguf" --vae "$BENNY_SD/models/full_encoder_small_decoder.safetensors" \
      --offload-to-cpu --max-vram "${VRAM:-2.5}" --attn-type off,diffusion=flash --vae-tiling -t 4 -r "$BENNY_ART/$from.png" -p "$(cat "$here/$prompt.txt")" \
      --cfg-scale 1.0 --sampling-method euler --steps 4 -W "${size%x*}" -H "${size#*x}" --seed "$seed" --disable-image-metadata -o "$BENNY_ART/$name.png"
  fi
  [[ -s $BENNY_ART/${name}4.png ]] || guard -M upscale --upscale-model "$BENNY_SD/models/RealESRGAN_x4plus_anime_6B.pth" -i "$BENNY_ART/$name.png" -o "$BENNY_ART/${name}4.png"
done 3< "$here/jobs.txt"
