# DODGE THE X! 🎯

A real-time Computer Vision party game for the browser inspired by **Wooshi – Paper Party (Dodge the X!)**.

Move, crouch, lean, and jump in front of your webcam to dodge yellow-black hazard **Red X** boxes before the **3 – 2 – 1** camera flash snaps a tilted **Polaroid** photo of you!

## ✨ Features
- **100% Local On-Device Computer Vision:** Powered by MediaPipe `PoseLandmarker` (`pose_landmarker_full.task`, bundled locally — no external model CDN needed and video never leaves your device).
- **1-Player & 2-Player Modes:** Pixel-accurate per-person silhouette outlines (Orange & Cyan) with persistent 2-player tracking.
- **Anti-Cheat Edge Detection:** Leaving or hugging frame edges lights up that border red and deducts points.
- **14+ Escalating Patterns:** Classic Trio, Diagonal Climb, Floor is Lava, Twin Gates, Center Squeeze, Minefield, and more.
- **Hands-Free Exit Gesture:** Hold both hands on your head for 1.5 seconds (`Hands on head to exit`).
- **Polaroid Photo Album:** Download individual round snapshots or a full match collage PNG.
- **Bilingual UI & Voice:** Instant switch between **Persian (فارسی)** and **English**.

## 🚀 Play Online (GitHub Pages)
- **Dodge the X! (جاخالی از ایکس):** https://nima30019.github.io/dodge-the-x/
- **فوتبال هوایی! (Puck Duel — 1P vs Bot & 2P, 100% Persian):** https://nima30019.github.io/dodge-the-x/football/
- **قِرِش بده! (Gheresh Bede — 2P Competitive Dance AR Game, 100% Persian):** https://nima30019.github.io/dodge-the-x/gheresh/

Open any link on any laptop, PC, or mobile browser and allow camera access (`HTTPS` is required by browsers for webcam access).

> Tip: Append `?demo=1` to the URL to preview in Demo Simulator mode without a webcam.

## 💻 Run Locally
```bash
node server.js
```
Then open `http://localhost:8080` in your browser (or double-click `start.bat` on Windows).
