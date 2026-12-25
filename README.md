# VisionFit

Mobile fitness prototype with a 30-minute guided workout, live electronic music, meal diary, goal planner, and a client-side body scan. Open `index.html` in a modern browser or run `python3 -m http.server 8080` from this directory and visit http://localhost:8080.

## Home feed

Home is a vertical snap-scroll feed. Swipe up or down, or use the side dots, to move between Today’s Workout, Body Progress, Measurements & Stats, and Nutrition & Goals. Quick scan opens the 2-photo body scanner.

## Try the workout

1. Select **Start workout** with the coach switched on. The first voice cue introduces the exercise. The workout progresses through three ten-minute blocks.
2. Open **Coach** and tap **Hear next cue** to test speech. Music dips to 18% of the selected level while speech is active and fades back afterward. Disabling the coach cancels voice prompts.
3. Use the headphones button to adjust the mix volume or choose a local audio file. The built-in track uses a live Web Audio sequencer. The player only controls sound inside VisionFit.
4. Pause from the live workout to stop the timer, voice and music together. Keep the page active for reliable timing.

Speech uses the browser's speech synthesis engine, preferring an installed English voice. Device support varies. Prompts are scripted and timed, with on-screen text if voice playback fails.

## Body scan

1. Open **Goals**, then **Explore ▾ → Front & side photos**.
2. Add a front photo and a side photo, or tap **Try sample scan**. Enter height in centimetres.
3. The browser runs MediaPipe Pose Landmarker and person segmentation on the device. Calipers snap to crown, feet, shoulders, chest, waist, hips, thigh, bicep, forearm and wrist.
4. Drag any dot to fine-tune. Chest, waist, hips, shoulders, bicep, forearm, wrist and thigh circumferences update from the front and side widths.
5. **Timeline** shows a 2D Before / Intermediate / Goal check-in using the scanned photo, with optional clean background cutout.

Sample photos live in `samples/`. Photo estimates are not medical measurements.

## Demo data

Goal physique art is illustrative. Workouts and meals still use sample entries. Photos and selected files stay in the current page session. The latest scan and the previous scan are kept in this browser so the home feed can show week-over-week deltas.
