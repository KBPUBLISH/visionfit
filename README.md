# VisionFit

Mobile fitness prototype with guided 30 min, 45 min, and 1 hr workouts, live electronic music, meal diary, goal planner, a client-side body scan, and server-side milestone renders. Run `npm start` and visit http://localhost:8080. The render route reads `OPENAI_API_KEY` on the server and never sends that key to the browser. On deploy, `/api/body-render` is the serverless function in `api/body-render.js`. Milestone edits send the uploaded front photo to OpenAI as multipart form data with `gpt-image-2.6-sunburst`. If OpenAI rejects a call, the app shows that error message.

## Home feed

Home is a vertical snap-scroll feed. The first card is a full-bleed future-self poster with today’s local date, a 7-day training strip, a projected goal chip, and the recommended workout. Missed days can be opened to see the timeline impact, absorbed into today, or kept on the original plan. Swipe up or use the side dots to move between Today, the 12-month Body Timeline, Measurements & Stats, and Nutrition & Goals. The timeline is a white horizontal carousel from Starting through Month 12 / Goal, with month pills, milestone dates, changing weight, BMI, waist and body-fat deltas, and a photo upload for each month. Measurements & Stats includes Hume-style Body Composition Fundamentals — weight, BMI, body fat, lean mass, skeletal muscle, and BMR — that update as you scrub the timeline. After plan setup, VisionFit analyzes the baseline and goal, then connects that journey to Train workouts and Food calorie, macro, and weekly energy-rhythm targets. **Generate milestone** asks the server to render that month. If a front photo is available, the server edits that photo so the render keeps the person's likeness. If no photo is uploaded, it generates a preview instead. The Before / Intermediate / Goal check-in can generate the same progression renders. The center **Scan** tab opens the 2-photo body scanner. Choose Goals shows Lean, Athletic, and Muscular looks generated from the user's front photo and measurements. The plan questionnaire asks training and lifestyle questions, calculates the timeline, and then renders Start through the goal in 3-month steps. After a timeline is created, it is saved with the profile. The Goals tab then opens that saved timeline, and **Change Goal** returns to the body picker without deleting the saved timeline until a new plan is created. Height and weight stay in the profile, and a Metric / Imperial switch updates displayed measurements across Body Scan, Home, and Goals.

## Try the workout

1. Open **Train** and choose **30 min**, **45 min**, or **1 hr**. Each length shows its blocks, focus, and a Start button. With the coach switched on, the first voice cue introduces the exercise.
2. On **Train**, open **AI Coach** and tap **Hear next cue** to test speech. Music dips to 18% of the selected level while speech is active and fades back afterward. Disabling the coach cancels voice prompts.
3. Use the headphones button to adjust the mix volume or choose a local audio file. The built-in track uses a live Web Audio sequencer. The player only controls sound inside VisionFit.
4. Pause from the live workout to stop the timer, voice and music together. Keep the page active for reliable timing.

Speech uses the browser's speech synthesis engine, preferring an installed English voice. Device support varies. Prompts are scripted and timed, with on-screen text if voice playback fails.

## Body scan

1. Open **Goals**, then **Explore ▾ → Front & side photos**.
2. Add a front photo and a side photo, or tap **Try sample scan**. Enter height in centimetres.
3. The browser runs MediaPipe Pose Landmarker and person segmentation on the device. Calipers snap to crown, feet, shoulders, chest, waist, hips, thigh, bicep, forearm and wrist.
4. Pick a measurement pill, then drag a caliper. A magnifier above your finger shows the edge, and Zoom 2x enlarges the photo. Tap any review value to type an exact tape measurement in the selected unit. Body fat updates from height and waist, and those measurements are sent with milestone renders.
5. **Timeline** shows a 2D Before / Intermediate / Goal check-in using the scanned photo, with optional clean background cutout. **Generate progression renders** creates intermediate and goal images on a white studio background.

Sample photos live in `samples/`. Photo estimates are not medical measurements.

## Demo data

Goal physique art is illustrative. Workouts follow the analyzed Lean, Athletic, or Muscular plan, and Food targets come from BMR, TDEE, and the selected goal. The meal diary still starts with sample logged entries. Save profile keeps measurements, the analyzed plan, milestone projections, and the workout calendar on this device. The latest scan and the previous scan are kept in this browser so the home feed can show week-over-week deltas. The plan-analysis route reads `OPENAI_API_KEY` on the server and falls back to the on-device physiological model when synthesis is unavailable.
