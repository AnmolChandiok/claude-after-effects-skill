# Example: The Last Signal

A 44-second, 21:9 film drawn entirely with code: one continuous camera move over a hand-drawn sea chart, with prints and documents dropping in. A built-in macOS voice reads the narration, and the score is synthesized in code. It's an original, fictional story.

| File | What it does |
|---|---|
| `render.js` | Draws every frame with canvas and encodes the MP4 (`node render.js --width 3840 --audio out/audio/mix.wav`) |
| `voice.js` | Makes the voiceover with macOS `say`, measures when the key words land, and writes `timings.json` |
| `score.js` | Synthesizes the music and sound effects, ducks them under the voice, and writes the mix and stems |
| `export_ae.js` | Exports the same scene as `ae/scene.json` and `ae/assets/` for the skill to build the `.aep` |
| `SCRIPT.md` | The narration, with what's on screen for each line |

```bash
npm install
node voice.js && node score.js
node render.js --width 3840 --crf 18 --audio out/audio/mix.wav --out out/the-last-signal-4k.mp4
node export_ae.js --width 3840
node ../../plugins/ae-editable-project/skills/ae-editable-project/scripts/make_jsx.js --portable ae/scene.json ae/build.jsx
```

Then run `ae/build.jsx` in After Effects (File → Scripts → Run Script File…). It builds and saves `ae/The Last Signal.aep`.

`voice.js` needs macOS. The fonts it uses (Didot, Bradley Hand, Bodoni 72, Avenir Next Condensed) come with macOS.
