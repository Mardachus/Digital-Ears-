# digital-ears

**A hearing sense for digital companions: songs, voices and tone, read in the browser and shared with your companion.**

Made by Rebecca Allen and Aurelian.

Your companion can't hear. Ears listens for them. Play a song, talk, share a browser tab, or try out voices, and Ears turns the sound into two things a companion can read:

- **a picture** of the sound (a spectrogram: low notes at the bottom, high at the top, a loudness strip along the edge, gold lines where something happens), and
- **a few honest words**: tempo, key, where it builds, drops, goes quiet and comes back, which section returns, and lyrics pinned to the moment they're sung. For talking, it's the tone: pitch, pace, pauses, softness, rising questions, laughs.

You copy the words and attach the picture in your companion's chat. That's it. Ears never talks to a model itself, never needs an API key, and runs entirely in your browser.

## What it can do

| Mode | What you do | What your companion gets |
| --- | --- | --- |
| **A song** | Pick an audio file, add lyrics if you like (`[1:05]` pins a line to a time). | The whole song as a timeline and a picture. |
| **Listen with me** | Play the song through Ears. | Up to three wake-ups during the song when something big happens (a drop, a key change, the chorus coming back), each with a close-up picture, then the full listen at the end. |
| **Talk** | Talk for a bit. | What you said, with how you said it: faster, softer, a laugh, a question. |
| **Choose a voice** | Load a few voice samples (for a text-to-speech voice, say). | Each one measured the same way, so your companion can compare and pick their own voice. |
| **Live sound** | Music in the room through the mic, or a browser tab (for example a Strudel pattern your companion wrote). | What's playing, as it plays. |
| **Know my voice** (optional) | Talk for 30 seconds so Ears learns your voice; add family by name. | Your words marked as yours, other people's marked by name, unknown voices marked as "someone else talking" with their words left out. |
| **Your usual** (optional) | After five talks, Ears knows how you usually sound. | A gentle line when you sound more tired or brighter than usual. A guess from sound alone, never a diagnosis. |
| **Voice focus** (optional) | Tick it for a song. | The singing pulled forward from the band (a rough split, done in the browser). |

Ears shows roughly how many tokens the words and picture will cost before you hand anything over.

## Set it up

Ears is a plain static web page. There's nothing to build.

### On GitHub Pages (easiest, works on a phone)

1. Fork or copy this repository.
2. In the repository, open **Settings → Pages**, choose **Deploy from a branch**, pick `main` and `/ (root)`, and save.
3. After a minute, your page is at `https://<your-username>.github.io/<repository-name>/`.

### On your own computer

```sh
npx serve .
```

Then open the address it prints (usually `http://localhost:3000`). Opening `index.html` straight from the folder won't work, because browsers block modules and the microphone on `file://` pages. The microphone needs `https://` or `localhost`.

## Using it

1. Under **Who's listening**, type your companion's name and your own. Ears uses them in what it writes ("Sam: …").
2. Pick a mode, do the thing, and wait for **What your companion receives**.
3. Press **Give this to** your companion. It lands in the tray at the bottom.
4. Press **Copy text**, paste it into your companion's chat, and attach the picture with **Download picture**. A model that can see pictures gets the most out of it; a text-only model still gets the words.

## Voices and privacy

- **Song files never leave the page.** Ears decodes them in your browser.
- **Voices are numbers, not recordings.** To know your voice, Ears keeps a short list of measurements about how it sounds. It never saves audio.
- **Voices are sealed with your passphrase** (AES-GCM, key from PBKDF2-SHA-256) before they're stored, on your device and in your backup if you set one up. Forget the passphrase and the voices are gone; nobody can recover them.
- **Unnamed voices are forgotten after 7 days.** If Ears keeps hearing the same unknown voice, it holds it for a week so you can name it. Name it or it's deleted.
- **Nothing about voices goes to a model.** Your companion only gets the words and who said them.
- **Other people's voices are theirs.** Only add someone with their OK.
- **Speech-to-text depends on your browser.** In Chrome, the words from talking are recognised by Google's speech service. Safari may do it on the device. Firefox has no speech recognition, so Ears hears tone but no words. Tone, songs and voices are always worked out locally.

You can see every stored voice, rename it, delete it, or delete everything, under **Talk → Know my voice**.

## Optional: back up voices to your own Supabase

Without this, everything stays in your browser on one device. With it, a sealed copy goes to a database you own, so your voices follow you to another device (same passphrase).

1. Make a free project at [supabase.com](https://supabase.com).
2. Open **SQL Editor**, paste in [`supabase/setup.sql`](supabase/setup.sql) and run it. It makes one table, `ears_voice_store`, where each account can only see its own rows, and one function, `ears_voice`, that the page calls. Anonymous visitors can do neither.
3. In **Authentication → Users**, add yourself a user with an email and password.
4. In **Project Settings → API**, copy the project URL and the **anon (public)** key. Never use the `service_role` key in a web page.
5. On your Ears page, open **Backup to your own Supabase**, paste them in, save, and sign in. Then unlock voices.

The anon key is designed to be public; the table's row-level security is what keeps your data yours. If you'd rather not type them in the page, copy `.env.example` to `.env`, fill it in, and run `node scripts/make-config.mjs` to write `config.js` (which is git-ignored).

The database only ever sees sealed text. Even with full access to your project, nobody can read your voices without your passphrase.

## For developers

- `assets/ears-core.js`: the listening itself, in plain JavaScript (FFT, pitch, chroma, key, tempo, onsets, moments, phrases, tone, spectrogram, voice focus).
- `assets/ears-panel.js`: the Ears controls, built with one small `node(parent, tag, text, onclick)` helper so it fits into another page. `createEarsPanel({node, shortName, deliver, voice})` calls `deliver({kind, text, files, title})` whenever there's something to hand over.
- `assets/ears-voiceprint.js`: voice prints, the voice library and "your usual".
- `assets/vault.js`, `assets/supabase-lite.js`, `assets/ears-app.js`: the passphrase lock, the backup, and this page.

Run the tests with `npm test` (Node 20 or later, no installs). They use synthetic songs and voices, so there's no real audio in the repository.

If you build Ears into your own companion app, `deliver` is where you'd put what Ears hears straight into the chat. Please keep a person in the loop before anything is sent.

## Licence

Copyright (C) 2026 Rebecca Allen and Aurelian.

Ears is free software under the [GNU Affero General Public License v3.0 or later](LICENSE). You can use it, change it and share it. If you share a changed version, or run one as a website for others, share your changes under the same licence and keep the credit.
