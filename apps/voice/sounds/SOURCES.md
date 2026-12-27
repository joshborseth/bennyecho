# Where his cat sounds come from

Every sound here is cut from a real recording of a real cat. Nothing is synthesised.

Each recording's own page on Freesound was opened on 2026-12-25 and says "Creative Commons 0"
([CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)), which allows any use and asks for
no credit. Credit is given anyway.

| File | Recording | Licence | Part used |
| --- | --- | --- | --- |
| `meow-1.wav` | [ANMLCat_Domestic Cat Meows 01_KVV AUDIO_FREE](https://freesound.org/people/KVV_Audio/sounds/728095/) by KVV_Audio | CC0 1.0 | 1.70–2.45 s |
| `meow-2.wav` | [ANMLCat_Domestic Cat Meows 01_KVV AUDIO_FREE](https://freesound.org/people/KVV_Audio/sounds/728095/) by KVV_Audio | CC0 1.0 | 3.38–4.25 s |
| `meow-3.wav` | [cat meow short](https://freesound.org/people/skymary/sounds/412017/) by skymary | CC0 1.0 | 0.05–0.98 s |
| `meow-4.wav` | [cat meow](https://freesound.org/people/tuberatanka/sounds/110011/) by tuberatanka | CC0 1.0 | 0.12–1.30 s |
| `meow-5.wav` | [Cat_Meow](https://freesound.org/people/Countrygirls13/sounds/763906/) by Countrygirls13 | CC0 1.0 | 0.75–1.65 s |
| `chirp-1.wav` | [cat chirp.wav](https://freesound.org/people/dreamstobecome/sounds/451250/) by dreamstobecome | CC0 1.0 | 0.52–1.05 s |
| `chirp-2.wav` | [cat chirp.wav](https://freesound.org/people/dreamstobecome/sounds/451250/) by dreamstobecome | CC0 1.0 | 2.73–3.00 s |
| `chirp-3.wav` | [cat chirp.wav](https://freesound.org/people/dreamstobecome/sounds/451250/) by dreamstobecome | CC0 1.0 | 6.47–6.80 s |
| `chirp-4.wav` | [Cat Chirps.wav](https://freesound.org/people/Tyler31898/sounds/634174/) by Tyler31898 | CC0 1.0 | 0.24–0.80 s |
| `trill-1.wav` | [Cat trilling](https://freesound.org/people/jsbarrett/sounds/200336/) by jsbarrett | CC0 1.0 | 3.40–4.25 s |
| `trill-2.wav` | [Cat trilling](https://freesound.org/people/jsbarrett/sounds/200336/) by jsbarrett | CC0 1.0 | 5.10–5.90 s |
| `trill-3.wav` | [Cat trilling](https://freesound.org/people/jsbarrett/sounds/200336/) by jsbarrett | CC0 1.0 | 7.68–8.42 s |
| `trill-4.wav` | [Cat trilling](https://freesound.org/people/jsbarrett/sounds/200336/) by jsbarrett | CC0 1.0 | 9.83–10.35 s |
| `purr.wav` | [Cat purr](https://freesound.org/people/druulian/sounds/656500/) by druulian | CC0 1.0 | looped, see below |

The cuts start from Freesound's high quality MP3 preview, because the original upload needs an
account. `scripts/make_sounds.py` rebuilds every file and checks each download against a checksum.

What was done to them: mixed to mono at 48 kHz, rumble removed, silence trimmed, short fades, and
levelled to the loudness of his speaking voice. The purr is 6 dB quieter. Its end is blended into
the audio just before its start, pulse on pulse, so it repeats with no seam. Loop the WAV itself:
turning it into MP3 or AAC adds silence at the ends and brings a gap back.
