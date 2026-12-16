# Transitions and Auto DJ (issue #22, parts 1 and 2)

This change adds the transition view (part 1) and rule-based Auto DJ behavior (part 2) for
crossfades and Auto Mix. Part 3 (AI DJ, BYOK providers, keys or commentary) is intentionally not
built. There is no AI code, setting, dependency, network call or key handling anywhere in this
work.

Both features are built on the existing Automix analysis and dual audio elements. No new
dependencies were added, no new IPC channels, no new persisted settings, and playback still uses
two plain HTML audio elements.

## What users see

- **Player bar strip** (`TransitionBar` in `src/components/PlayerBar.tsx`): a compact strip above
  the seek bar, shown only when a transition is planned or running. It shows `Next` or `Now`,
  the transition type and length, a small curve canvas with editable overlap handles for the
  next transition, a `Next: ...` hint while a transition runs, and an `Edit` button that opens
  Now Playing. The player bar keeps its 88 px height and idle spacing.
- **Now Playing card** (`NowPlayingTransition` in `src/components/NowPlaying.tsx`): a full card
  under the track metadata. It shows the outgoing and incoming track names, overlapping volume
  curves in each track's own artwork accent color (via `useArtworkPalette`), a live playhead,
  the overlap band with start and end markers, the transition type and length, BPM and key
  lines, the planner's short reason, Fade / Cut / Echo out buttons, and a Reset button when an
  override is active. Handles are draggable and keyboard adjustable for the next transition.
  While a transition is running, its card is marked read-only with locked handles and a second
  editable card shows the transition after it. The decorative visualizer steps aside while the
  card is shown so the artwork keeps enough room on 16:9 heights.
- Reduced motion: when `prefers-reduced-motion: reduce` matches or the existing
  `reduceAnimation` setting is on, the canvas draws one frame and updates on a 500 ms interval
  instead of using `requestAnimationFrame`.

## Editable handles and overrides

- The overlap handles drag with pointer capture and adjust with arrow keys (`Home` / `End`
  jump to the limits). Length is clamped to `0.5` to `12` seconds in `0.1` second steps.
- Changing a handle or choosing a type writes a per-pair override into
  `src/stores/transition.ts`, keyed by `transitionKey(fromId, toId)` (`<fromId>><toId>`).
  Overrides hold an optional `type` (`fade`, `cut`, `echo`) and `fadeSec`.
- Overrides live in memory only. They are not persisted, not synced to the cloud, not included
  in backups and not shared with Rooms. The map is bounded to 32 pairs, dropping the oldest
  entry first.
- Reset clears the override for that pair, returning to the automatic plan.
- The engine subscribes to override changes: while a transition is armed but not started it
  cancels and re-arms with the new plan, otherwise it republishes the next plan. The user can
  therefore override any automatic choice (type or length) for the next transition, including
  the transition after a running one.

## Planning rules (`src/lib/transition-plan.ts`)

`planTransition(input)` is pure and deterministic. Inputs are the two tracks' ids and
durations, their cached plan analysis (`head`, `tail`, `intro`, `outro`, `key`), the requested
blend length, whether Auto Mix is on, whether edges are used (`smartFade || skipSilence`), and
any manual override.

### Choosing type and length

1. **Manual override type wins.**
   - `cut`: length 0, reason `Manual cut`.
   - `fade`: length is the override or requested length clamped to `0.5..12` s (6 s when none
     is set), reason `Manual fade`.
   - `echo`: reason `Manual echo out`; length is the override or requested length capped at 4 s,
     converted to whole repeats of the outgoing beat slice.
2. **Auto Mix is on** (`smartFade`), with requested length `crossfadeSeconds || 6`:
   - Tempo mismatch (both BPMs known and more than 4% apart): `echo` out. Tempos that do not
     line up hand over without a conflicting blend.
   - Key clash (both keys known and not compatible): `fade` shortened to at most 3.5 s (minimum
     0.5 s), so the two keys rub together for less time.
   - Otherwise: `fade` at the requested length, with beat alignment when tempos are within 4%.
     The reason says which parts matched (beats and key, beats, keys, or a plain Auto Mix fade).
3. **Plain crossfade** (Auto Mix off):
   - Requested length 0 or less: `cut` (no overlap; the natural end path hands over).
   - Otherwise: `fade` at the requested length clamped to `0.5..12` s.

### Mix-in and mix-out points

- With edges on (`smartFade` or `skipSilence`), the outgoing mix-out is the end of its sound
  (`duration - tail`) minus the blend length, and the incoming mix-in is its first sound
  (`head`); with edges off both use the raw ends and start.
- Auto Mix fades use beat-phase alignment: `planBlend` slides the outgoing start earlier by
  less than one beat so the incoming song's beat at the blend middle (or its first sound when
  the tempos do not match) lands on an outgoing beat. Tempo is never stretched and playback
  rate is never changed.
- `cut`: `outAt` is the end of the outgoing sound, `inAt` the first sound of the incoming one.
  There is no overlap window; the engine lets the normal end path switch tracks.
- `echo`: the outgoing song's last beat slice repeats with decay while the incoming song fades
  in. Slice length is `60 / bpm` clamped to `0.25..0.6` s (0.35 s when BPM is unknown), repeat
  count is `round(target / slice)` clamped to `2..10`, and the resulting length is capped at 4 s.
  `outAt` sits one slice plus 0.1 s before the sound end so the deck does not run out before the
  first rewind.

### Tempo and key matching

- BPM comes from the existing analysis (`outro.bpm` or `intro.bpm`). `tempoMatch` is true when
  both BPMs are known and differ by at most 4%, false when both are known and further apart, and
  null when either is unknown.
- Key detection lives in `src/lib/musical-key.ts`. It builds a 12-bin chroma vector from up to 48
  frames spread across the decoded audio (4096 point Hann FFT, 65 to 2000 Hz, spectral peaks
  refined by parabolic interpolation), correlates it with the Krumhansl-Kessler major and minor
  key profiles, and returns null for silence, short, sparse or unclear audio (confidence below
  0.55 or fewer than three active pitch classes). Names use sharp spelling (`F# minor`).
- Keys map to the Camelot wheel (`8B` is C major, `8A` is A minor). `keysCompatible` is true for
  the same key, the relative major/minor (same number, different letter), or a neighbour one
  number away with the same letter, wrapping 12 to 1. It is false for other known pairs and null
  when either key is unknown.
- When tempo or key is unknown, that rule is skipped rather than guessed.

## Engine integration (`src/lib/audio.ts`)

- `planBlend` moved into the planner module and is re-exported from `audio.ts` unchanged, so
  the existing beat-alignment behavior and tests are preserved.
- `maybeArmTransition` uses `planTransition` for the current and next queued track, honoring
  repeat, shuffle, end-of-song sleep timer and Rooms. A cut or a zero length plan is not armed;
  the normal end path handles it. In Rooms transitions stay off.
- `beginFade` resolves the incoming stream, waits for its analysis (up to 2.2 s), re-plans once
  the analysis is in, sets the standby element's start point to `plan.inAt`, waits until
  `plan.outAt` (scaled by playback speed), then starts the overlap. A refused or failed start
  aborts to the natural path and is not retried for that pair.
- The 25 ms fade tick already used for equal-power fades now also handles echo out: at each
  slice boundary it rewinds the outgoing element to `plan.outAt`, with decaying outgoing gain
  (`0.62^k * (1 - 0.3 * within)`) while the incoming gain rises with `sin(p * pi / 2)`. An extra
  rewind guards the natural end of the outgoing file during echo. Equal-power fades keep their
  existing `cos` / `sin` law.
- The view clock pauses and resumes with playback: pausing mid-transition stores `pausedAt` and
  publishes it, resuming shifts `startedAt` forward by the pause length and publishes again, so
  the playhead freezes and resumes with the audio. An interrupting change aborts the fade and
  clears the active state.
- The store receives only event level updates: `active` at start, pause, resume and end, and
  `next` when the planned pair or its plan changes. Nothing is written per 25 ms tick.
- `next` is planned ahead of time for the current plus next queued track while idle, and is
  refreshed on queue, index, repeat, shuffle, analysis completion, playback setting changes,
  overrides and track changes. While a transition runs, `next` is the pair after the incoming
  track.
- When the transition completes, `completeTransition` clears `active`, keeps the promoted deck
  unchanged, and republishes `next` in its `finally` block.

## Settings interactions

- `crossfadeSeconds` and `smartFade` (Automix) drive planning exactly as before. Auto Mix with
  crossfade length 0 still uses a 6 s default. Both off means no transition view and no plan.
- `skipSilence` turns on edge trimming in planning even when Auto Mix is off.
- `reduceAnimation` or `prefers-reduced-motion` switches the canvas to a slow interval update.
- The sleep timer's end-of-song mode prevents arming, and its closing fade is unchanged.
- Rooms keep transitions off.
- No new settings are persisted for this feature.

## Visual and performance details

- `src/components/TransitionView.tsx` holds the pure helpers (`curveAt`, `bandGeometry`,
  `fadeSecFromDrag`, `planProgress`, `planHeadline`, `formatClock`, `planTempoText`,
  `planKeyText`) and the components (`TransitionBar`, `NowPlayingTransition`). The canvas draws
  straight to the bitmap with device pixel ratio scaling; React does not re-render per frame.
- The draw loop runs only while a transition is active and motion is allowed. It cancels on
  unmount and pauses drawing when the document is hidden. Idle views draw once.
- Curves are normalized gain curves matching the engine: equal-power `cos` / `sin` for fades,
  `0.62^k * (1 - 0.3 * within)` pulses for echo out, and a step marker for cut.
- Handles are `role="slider"` controls with `aria-valuemin`, `aria-valuemax`, `aria-valuenow`
  and `aria-valuetext`; type buttons use `aria-pressed`; the canvas has a descriptive
  `aria-label`.
- Artwork colors come from the existing `useArtworkPalette` hook for each track, so the two
  curves use the same artwork-driven theming as the rest of the app.

## Limitations

- No vocal masking, bass filter or tempo stretch: those need native DSP and remain out of
  scope. Auto DJ works with beat-phase alignment within 4% and echo out on tempo mismatch.
- Echo out rewinds the outgoing audio element within its last buffered slice; unusual audio
  files with shorter buffers or very high BPMs may make the repeat less smooth. If a deck fails
  to play the standby element, the engine falls back to the natural end path.
- Keys and tempos that the analysis cannot determine are treated as unknown and skipped by the
  matching rules.
- The UI was checked with jsdom render tests and builds, not viewed in a real Electron window.
  Visual fit on small windows and 16:9 laptop heights needs a manual check.

## Testing

- `tests/musical-key.test.mjs` and `tests/analysis.test.mjs`: key detection for major/minor
  chords at several sample rates, silence and single tone rejection, Camelot table and
  compatibility rules, determinism and runtime bound, sliced versus one-shot equality, and the
  frozen analysis reference kept strict for every non-key field.
- `tests/transition-plan.test.mjs`: rule table for plain crossfade, Auto Mix, tempo mismatch,
  key clash, manual overrides, bounds, echo calculations, mix points, `planBlend`
  compatibility, and store validation and bounds.
- `tests/automix-dj.test.mjs`: planned next transition ahead of time, live view and the pair
  after it, pause and resume clock shift, length override, cut override, Auto Mix echo out with
  rewinds and decaying volumes, and behavior with transitions off.
- Existing `tests/automix-transition.test.mjs` and `tests/automix-interrupt.test.mjs` still pass.
- `tests/transition-view.test.mjs`: pure helpers and jsdom renders of the bar and full card,
  handles, keyboard, type overrides, Reset, cut marker, running plus next preview, paused state
  and reduced motion.

`npm test` passed 1087 tests, including all of the above and the existing suite. Manual checks
for the PR author: let a crossfade and Auto Mix run in the real app, watch the strip and the
Now Playing card at different window sizes, drag handles and switch type for the next pair, check
reduced motion, pause and resume mid-transition, and listen for glitches on echo out.
