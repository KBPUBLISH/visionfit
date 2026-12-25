# VisionFit

Mobile fitness prototype with a 30-minute guided workout, live electronic music, meal diary and goal planner. Open `index.html` in a modern browser or run `python3 -m http.server 8080` from this directory and visit http://localhost:8080.

## Try the workout

1. Select **Start workout** with the coach switched on. The first voice cue introduces the exercise. The workout progresses through three ten-minute blocks.
2. Open **Coach** and tap **Hear next cue** to test speech. Music dips to 18% of the selected level while speech is active and fades back afterward. Disabling the coach cancels voice prompts.
3. Use the headphones button to adjust the mix volume or choose a local audio file. The built-in track uses a live Web Audio sequencer. The player only controls sound inside VisionFit.
4. Pause from the live workout to stop the timer, voice and music together. Keep the page active for reliable timing.

Speech uses the browser's speech synthesis engine, preferring an installed English voice. Device support varies. Prompts are scripted and timed, with on-screen text if voice playback fails. There is no pose detection or remote AI service.

## Demo data

The goal photos are fictional illustrations. Scanning is simulated. Measurements, nutrition and workouts are examples. Entries and selected files stay in the current page session and reset on refresh.
