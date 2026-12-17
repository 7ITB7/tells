# TELLS

A lie-guessing party game. Record a story (true or made up), let the machine read the "tells" in your face, voice and words, have your friends vote, then reveal the truth and keep score. Includes a lip reader.

**For fun only.** No method, human or machine, reliably detects lies from video. People average about 54% (Bond & DePaulo, 2006). TELLS says so in the app.

- Face reading: Google MediaPipe Face Landmarker, bundled in `vendor/` and run in the browser.
- Voice reading: pitch, pauses, pace and wobble, worked out in the browser from the clip's sound.
- AI (optional, your own OpenRouter key in Settings): transcript, word tells, the detective, follow-up questions and the lip reader. Default model: Gemini Flash (needs audio + image input).
- Videos never leave the device except the sound (and mouth pictures in the lip reader) when the AI is on.

Static site, no build step. Host with GitHub Pages from `main` / root.
