<img src="assets/icon.svg" width="64" height="64" alt="">

# BennyEcho

Benny is a real cat. This turns an Echo Show 8 into his room: he lives on the screen as a drawing that moves,
listens for his name, answers out loud, and runs the music, the lights, the timers and the agents in T3 Code.

| Folder | What it is | Runs on |
| --- | --- | --- |
| [`apps/face`](apps/face) | Benny himself and the interface around him, as a web page | the Echo, or any browser |
| [`apps/shell`](apps/shell/README.md) | Android home app: the page, the microphone, his name, volume, start on boot | the Echo |
| [`apps/hub`](apps/hub/README.md) | What he understands and does, timers, memory and every secret | a computer at home |
| [`apps/voice`](apps/voice/README.md) | Speech to text, his speaking voice, real meows and purrs | the same computer |
| [`packages/protocol`](packages/protocol/src/index.ts) | The messages between the Echo and the hub | both |

How the parts fit together, and the rules they keep, are in [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

## Try it

```sh
bun install
cd apps/face && bun run dev      # the page, at http://127.0.0.1:5199; ui.html there needs no hub
cd apps/hub && bun run chat      # talk to him in a terminal
```

The drawings of Benny are not in this repository, so a fresh checkout shows the interface without the cat.

## Check it

```sh
cd apps/hub && bun run typecheck && bun test
cd apps/face && bun run build && bun test && bun scripts/ui-check.ts
cd apps/voice && uv run pytest
apps/shell/scripts/echo.sh test
```

Created in [T3 Code](https://t3.codes).
