# Project chat input replay

This benchmark opens the real Orca desktop application in an isolated profile, creates 3, 4 or 5 bots and holds the same number of background PTYs per bot through the host’s normal terminal RPC. It uses two rooms and 24 historical posts. Each phase inserts 40 Chinese characters into the real composer and publishes four deterministic group messages. Replies are set to mentions-only, so the replay needs no model credentials and makes zero model calls.

The idle phase holds all terminals open. During the burst phase each PTY emits 40 lines with a 984-byte ASCII payload at 100 ms intervals. The driver checks each terminal’s completion marker through the terminal read API. No terminal panel is visible. The driver switches rooms, checks the Electron window remains hidden and unfocused, and saves raw measurements. For per-arm evidence keep the reports from identical OS, hardware, power policy, build type, script digest and replay inputs.

## Run on macOS or an isolated Windows runner

Use the Node and pnpm versions pinned by the checkout. Install dependencies with its frozen lockfile and prepare Electron native modules with `pnpm ensure:electron-runtime`. The benchmark and its sibling `terminal-output.cjs` must be present in the same relative location in **both** checkouts. The upstream control uses existing Orca groups. The candidate uses project-scoped task chats.

On macOS:

```bash
export ORCA_BACKGROUND_LAUNCH=1 VITE_EXPOSE_STORE=true
pnpm run build:electron-vite
node --import tsx tests/tools/benchmarks/project-chat/measure.mjs --mode=legacy --out=/tmp/project-chat-baseline.json
```

In the candidate checkout build the same way and pass `--mode=project --out=/tmp/project-chat-candidate.json`. On Windows use PowerShell:

```powershell
$env:ORCA_BACKGROUND_LAUNCH = "1"
$env:VITE_EXPOSE_STORE = "true"
pnpm run build:electron-vite
node --import tsx tests/tools/benchmarks/project-chat/measure.mjs --mode=project --out=project-chat-candidate.json
```

Use `--size=3`, `--size=4` or `--size=5` for one load. Default runs all three loads in fresh profiles. A missing terminal, missing marker, wrong group mode or incomplete input sample fails the corresponding run. Run from a clean checkout or supply a source identifier for a recorded working-tree snapshot using `--source-revision`.

## Scope of the counters

- Input timing starts when the renderer receives the synthetic input event and ends after two renderer animation frames. This is a software response proxy. It excludes physical keystroke, native IME candidate selection, compositor presentation, and panel scan-out.
- Progress arrival and room-switch times end at DOM visibility. The progress payload is recorded text sent through the host as an owner post, not a provider token stream. The hidden-window app memory sample comes from Orca’s memory API and has that sampler’s process coverage and refresh cadence. PTY subprocess RSS and GPU VRAM need separate instrumentation.
- JSON contains raw frame intervals, long-animation-frame entries where supported, visible-progress and switch observations, and the measurement metadata. Display-backed IME/presentation acceptance and Windows validation require independent measurements.

The replay disables background throttling for its isolated renderer on both builds, without showing the window. On windowless CI hosts frame scheduling can still be slower than on a display. Sampling waits for both frames from every input, including the last sample. Report that cadence alongside the software proxy before comparing it to a display-backed run.

Each progress update records both the host call to Playwright's visibility observation and the time at which a MutationObserver first finds the text in the rendered room. Each tab switch records the whole action and the interval from the actual click event to a visible destination room. The event-based measurements exclude Playwright's actionability and polling waits. All are DOM timings.

`progressStages` records renderer clock offsets at the send invocation, its durable host acknowledgement and the first scoped group notification. Match them to `observedProgressToDomMs` by phase and index. A fast acknowledgement followed by a late DOM mutation localizes the remaining delay to the path from notification to rendered text.

For the burst IME check the driver opens a Chromium composition, waits for the first output line from every PTY, presses the IME confirmation key and commits the composed word. It compares the draft and room timeline before and after. The 40 timed input samples start after this check. One additional progress post per condition arrives while the user is reading earlier content; the report includes the wheel-to-scroll-event time and scroll offset change. `managedTotalBytes` sums all process groups covered by Orca's Resource Manager including browsers, agents and terminals. The platform memory metric and sample age are recorded. Physical screen presentation and OS candidate selection are outside this software run.

After the 9-PTY samples the driver profiles one additional post with the Chromium CPU profiler. It records time to DOM text, element visibility, a microtask, a message-channel callback, a timer and the next frame. Self times are aggregated by function and bundle filename. On Windows the workflow also runs a separate 9-PTY comparison with `--foreground-frames`. This passes Chromium’s occlusion, renderer and timer backgrounding switches to the isolated process, checks which switches Electron accepted, and keeps every native window hidden. The resulting frame intervals describe the runner; these are separate diagnostic reports.
