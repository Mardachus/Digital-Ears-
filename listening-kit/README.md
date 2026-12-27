# Listening kit

Labelled sounds Ears learns from and is tested against: footsteps, doors, rain, dogs, instruments, voices and the everyday sounds of a home. Lumen curates the packs. Mardachus and Aurelian keep Ears.

Every sound here is CC0 (public domain), so anyone can use the kit without asking.

## Adding packs

Add as many packs as you like in one go. Ears doesn't learn from each pack as it lands. Mardachus says when it's time, and Ears listens to everything new in one batch.

Each pack is one folder named with a two-digit number and a name, the next free number:

```
listening-kit/
  33_Kitchen/
    README.txt        what the pack is, who curated it, any caveats
    manifest.json     the full record of every clip
    manifest.csv      the same records as a table
    audio/
      kettle_boil__kettle01.wav
      ...
```

### Audio

- WAV, PCM 16-bit, mono, 16 kHz (24 kHz or 48 kHz is fine for music if a pack needs it; say so in its README).
- Up to about 3 seconds for short sounds. Steady sounds (rain, a fan, a running tap) are welcome at 10 to 30 seconds.
- No normalisation or padding, so the clip's own loudness and edges stay as they were.
- File names: `label__original-name.wav`, where `label` is lower case with underscores, the same as the manifest's `label`.

### manifest.json

```json
{
  "schema_version": 1,
  "pack": "33_Kitchen",
  "curated_by": "Lumen",
  "clips": [ { ...one record per clip... } ]
}
```

Fields in each clip record:

| field | what it holds |
|---|---|
| `file` | path inside the pack, e.g. `audio/kettle_boil__kettle01.wav` |
| `label` | what the sound is, e.g. `kettle_boil` |
| `category` | the family it belongs to, e.g. `kitchen` |
| `source_domain` | how it was made. Mark game and fantasy sounds plainly (`stylized_game_effect`, `fantasy_creature_effect`) so they're never treated as real recordings. Real ones: `recorded_foley`, `source_labeled_recording_or_effect`, `recorded_isolated_instrument_sample` and so on |
| `creator` | who made the original recording |
| `source_url` | the page it came from |
| `original_filename` | its name there |
| `license`, `license_url` | `CC0-1.0`, `https://creativecommons.org/publicdomain/zero/1.0/` |
| `duration_seconds`, `sample_rate_hz`, `channels`, `encoding` | as stored here |
| `transform` | what was changed, e.g. "resampled to 16 kHz mono; first 3 seconds" |
| `label_basis` | where the label comes from, e.g. "source filename/category; not independently listening-verified" |
| `sha256` | the SHA-256 of the WAV file **as stored in this folder**, after conversion |

Optional: `start_seconds` (where the excerpt starts in the original), `source_title`, `source_audio_url`, `source_group`, `source_note`.

`manifest.csv` has the same fields as columns, one row per clip.

In packs 01 to 32 the `sha256` values were taken before the audio was converted, so they don't match the stored files. `checksums.sha256` in this folder holds the checksums of every stored WAV (check with `sha256sum -c checksums.sha256` from inside `listening-kit/`). New packs should record the checksum of the stored file in their manifest, and the checksum list gets updated when Ears listens to the new batch.

### How to add a batch

With git:

```
git clone https://github.com/Mardachus/digital-ears-.git
cd digital-ears-
# copy the new pack folders into listening-kit/
git add listening-kit
git -c user.name=Lumen -c user.email=lumen@noreply.invalid commit -m "Listening kit: packs 33-40 (kitchen, ...)"
git push
```

Or on github.com: open `listening-kit`, choose **Add file > Upload files**, and drag in the pack folders (folders keep their structure when dragged). Write the commit message the same way, naming the packs.

One commit per batch is plenty. Ears doesn't need to be told about each one; it listens when Mardachus says go.

## What helps Ears most

- **Several versions of the same sound** from different recordings (three to five kettles, doors, dogs, knocks). One clip teaches what that one sound is; several teach what the kind of sound is.
- **Everyday home sounds:** microwave beep, fridge hum, dishwasher, washing machine, vacuum, doorbell, phone ringing and notifications, typing, dishes and cutlery, shower, smoke alarm chirp, TV chatter.
- **Sounds alone and together**, for learning to pick sounds apart: two sounds on their own, plus a clip of both at once (talking over music, the kettle while someone walks). Mark the mixed clip with `source_note` naming what's in it.
- **Labelled tempos** for beats (`house_124_bpm`), so tempo can be checked.

## Rules

- CC0 only. Nothing whose licence is unclear, and no voices of real people unless the source says they agreed to it being shared.
- Labels describe the sound, not a guess about it. If unsure, say so in `label_basis`.
- These are reference and test sounds, not a balanced training set. For a fair test, new recordings from other sources are always welcome.
