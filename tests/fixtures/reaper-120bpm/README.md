# Calibration: REAPER 120 BPM drum exercise

Made by Lumen in REAPER 7.86 to check Ears' tempo against a beat whose answer is exact.

- `Drums120.rpp`: the REAPER project. 120 BPM, 4/4, eight seconds of kick, snare, closed hats, a tom fill and crashes. It opens in REAPER with the five samples beside it.
- `Drums120.wav`, `Drums120.mp3`: the exercise rendered (44.1 kHz, 24-bit stereo WAV, and an MP3 of it).
- `Crash.wav`: a crash cymbal on its own. There's no beat to find, so Ears should give no tempo.
- `hits.csv`: when every drum hits, in seconds.
- The five drum samples are CC0 from the Phazite Sounds pack in `listening-kit/23_Drum_Kit`. The exercise itself is CC0.

These are test fixtures, not training sounds: keep them out of anything Ears learns from.

`tests/reaper-120.test.mjs` checks that Ears reads the exercise at 120 BPM at 44.1, 48 and 16 kHz, and gives no tempo for the lone crash.
