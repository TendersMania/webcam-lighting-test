# Test plan (Phase 1)

## Automated

### Unit tests (`npm test`, Vitest)
Synthetic 160x120 frames generated as the RAW (unmirrored) camera image.

| Scene | Expected |
|---|---|
| Dark (uniform 25) | Top issue "too dark", headline mentions too dark, poor, no arrow |
| Bright (uniform 250) | "Too much light" headline, not call-ready |
| User's left lit (raw image brighter on the right) | "Light is coming from your left" tip, LEFT arrow |
| User's right lit | "Light is coming from your right: turn slightly toward it", RIGHT arrow |
| Backlit (bright background, dark center) | "Window or bright light behind you: face the window instead" |
| Good (even, mid-bright) | Score >= 80, "Looks great, you're call-ready!" |
| Overhead gradient | "overhead" issue |
| Warm RGB | color = warm |

Plus: face box is used instead of the center region, one outlier frame does not flip
guidance (smoothing), centering arrows use mirrored coordinates, centering beats lighting
arrow, off-center face is not "call-ready".

### Browser test (`npm run test:e2e`, Playwright + headless Chromium)
Runs the production build (with CSP) and feeds Chromium's fake camera from .y4m clips.

- Same 6 synthetic scenes: checks the arrow direction shown on screen, headline and score.
- Real portrait photo (MediaPipe public test asset): MediaPipe loads under the CSP, face is
  detected inside the oval; shifted photo shows "Move left"; photo with strong light on the
  user's left shows the LEFT "Turn toward the light" arrow.
- Every scene: no network requests to any other origin, no console errors.
- Error flows (getUserMedia stubbed): NotAllowedError, NotFoundError, NotReadableError,
  and no `navigator.mediaDevices` each show the right message and move focus to it.
- Camera picker appears with 2 cameras; device panel shows resolution; results line has the
  `Lighting: N/100, Fix: ...` format.
- Mobile 390x844 + dark mode + reduced motion: no horizontal scroll, arrow animation off.

### Lighthouse 13.6 (mobile and desktop presets, against `vite preview`)
Performance 100, Accessibility 100, Best Practices 100, SEO 91 (robots.txt missing; Phase 2 SEO).

## Manual checks (need a real device; not possible in a headless container)

1. Real webcam in Chrome, Safari, Firefox (desktop) and Safari iOS / Chrome Android.
2. Sit with a window to one side: arrow points toward the window, and turning toward it raises the score.
3. Sit with a window behind you: "Window behind you" tip appears.
4. Dark room vs desk lamp in front: score goes from red to green.
5. Laptop screen as only light: "Light is coming from below" tip.
6. Move to the edge of the frame: "Move left/right/up/down" arrow, oval turns amber.
7. Block camera permission in browser settings, reload: "Camera access was blocked" with steps.
8. Open the camera in Zoom/Teams first (Windows especially): "being used by another app".
9. Two cameras (e.g. laptop + USB): picker appears and switching works.
10. Microphone meter moves when speaking; test tone plays three beeps.
11. Keyboard only: Tab through Start, theme toggle, camera picker, mic, tone, Finish, results buttons.
12. Screen reader (VoiceOver/NVDA): score meter is announced; guidance announced when it changes.
13. Check the thresholds feel right with several webcams and skin tones; tune `src/guidance.ts`.
