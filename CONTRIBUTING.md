# Contributing

Thanks for helping. A few notes so changes land smoothly.

## Layout
- The skill lives in `plugins/ae-editable-project/skills/ae-editable-project/`.
  - `SKILL.md`: the workflow Claude follows.
  - `references/scene-spec.md`: the scene format.
  - `scripts/aelib.jsx`: the builder that runs inside After Effects.
  - `scripts/make_jsx.js`: turns a scene into a self-contained `build.jsx`.
  - `scripts/run_in_ae.sh`: runs a build in After Effects on macOS and waits for it.
- `examples/the-last-signal/` is a full worked example.

## Changing the builder (`aelib.jsx`)
After Effects scripting is **ExtendScript (ES3)**:
- Don't use `let`, `const`, arrow functions, `forEach`/`map` or `JSON`.
- Don't use chained ternaries (`a ? b : c ? d : e`), which ExtendScript misreads. Use a lookup table.

Test any change on a tiny scene first (one text layer, one shape, one precomp). Then run a full build and compare its check stills with the original frames:

```bash
node scripts/make_jsx.js --quiet scene.json build.jsx
scripts/run_in_ae.sh build.jsx "/abs/path/Test.aep" 600
```

The build log must report `issues: 0`.

## Test cases
Each folder in `evals/` is one case:
- `prompt.md`: the user's request
- `case.yaml`: what success looks like
- `graders/`: one checkable statement per file
- `files/`: inputs

New cases from real projects are the most useful contribution. Hard ones are best: several objects, word-timed text, a moving camera, audio. With Claude Code you can run them with `claude plugin eval .` from the skill folder.

## Pull requests
Say what you changed and how you checked it: the build log result, and stills compared at which times.
