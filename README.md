# Mixwave

Mixwave is a lightweight, browser-friendly DJ workstation inspired by Serato DJ Pro. It focuses on core mixing workflows—dual decks, transport controls, looping, EQ, tempo nudging, BPM hints, and a constant-power crossfader—without requiring any installs or backend services.

## Features
- Dual decks with real-time waveforms, cueing, looping, and per-channel EQ (low/high shelves)
- Object-based track library so you can preload multiple local files and send them to either deck
- Constant-power crossfader, master gain, panic/mute button, and optional quantized jumps
- Pitch slider with ±8% range plus one-tap BPM sync that adjusts playback rate and relative position
- Automatic (lightweight) BPM estimation, waveform drawing, and time displays
- Responsive layout that works on desktops and larger tablets using standard browser APIs only

## Getting Started
1. Serve or open the project root in a modern browser (Chrome, Edge, Safari, or Firefox). For a quick static server:
   ```bash
   cd /workspace
   npx serve .
   ```
2. Navigate to the hosted address (for `serve`, it prints the local URL) and click **Enable Audio Engine**. Browsers block audio until you interact with the page.
3. Drag in audio via the deck loaders or use the **Track browser → Add files** control to stage multiple tracks. The browser never uploads your files—they stay local.

## Usage Notes
- Transport: `Play / Pause`, `Stop`, `Set Cue`, and `Jump to Cue` control each deck independently.
- Looping: choose a loop length (seconds) and press **Loop** to set an in/out on the fly. Use **Exit Loop** to disable.
- Tempo: the pitch fader adjusts playback rate ±8%. **Sync** matches tempo/phase with the opposite deck when both have BPM data.
- Mixing: adjust each channel gain plus the master gain. The crossfader uses a constant-power curve so blends stay even.
- EQ: low and high shelves provide quick tone shaping per deck. Reset them by double-clicking their sliders.
- Quantize: keep it on to snap cue/seek operations to the nearest quarter-beat (derived from BPM detection).

## Limitations & Next Steps
- Works entirely in-browser: no cloud storage, streaming catalogs, or MIDI/USB controller support.
- BPM estimation uses a lightweight autocorrelation and may drift on complex songs—treat it as guidance.
- Effects, stems, sampler slots, hot cues, and recording aren’t implemented yet but the codebase is structured for future modules (`app.js`).

Feel free to extend Mixwave with additional effects, controller mappings, or persistence; it’s intentionally approachable for experimentation.
