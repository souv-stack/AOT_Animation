# Eren and Mikasa, in Pixels

An interactive pixel-art animation of Eren and Mikasa, drawn on an HTML canvas with plain JavaScript. A night sky of stars gathers into a vortex and settles into a black-and-white pixel portrait with a red scarf. Move your cursor (or finger) to scatter the pixels, and click to blast them outward.

No libraries, no build step, no dependencies. It runs by simply opening `index.html`.

## Live demo

**[https://souv-stack.github.io/eren-mikasa-pixel-art/](https://souv-stack.github.io/eren-mikasa-pixel-art/)**

## What it does

1. **Stars appear:** a twinkling night sky fades in, with a few bright sparkling stars.
2. **The vortex:** the stars, plus thousands of faint specks from outside the window, spiral in together.
3. **The portrait forms:** the specks turn from star-coloured dots into the pixels of the portrait as they land.
4. **It comes alive:** the hair and scarf sway gently, dust drifts upward, and the pixels react to you.

## Interaction

| Action | Effect |
| --- | --- |
| Move the mouse / drag a finger | Pushes nearby pixels away, harder when you move fast |
| Click / tap | Blasts pixels outward with a ripple |
| Stop moving | The pixels spring back to their places |

## Features

- Thousands of particles simulated with a spring, damping and swirl physics model
- Pixels are written straight into an image buffer and drawn once per frame, which keeps it smooth
- Settled pixels "sleep" until the cursor comes near, saving CPU
- The portrait is built from a source image at runtime: local contrast, grey-level posterising and ordered (Bayer) dithering give the retro pixel look
- Extra detail in the faces (they get a finer pixel grid), and a red accent kept only on the scarf
- Responsive: the pixel size and layout adapt to any window size, and the scene rebuilds on resize
- Sharp on high-density screens, and the pixel layer drops to a lower resolution on very large displays to stay smooth
- Respects `prefers-reduced-motion`: no flying-in intro, no swaying, no dust
- Works straight from a folder (no server needed), because the image is embedded in `image-data.js`

## Tech stack

- HTML5 Canvas
- Vanilla JavaScript (ES6)
- CSS

## Project structure

```
.
├── index.html       # Page, canvas, loading and error messages
├── style.css        # Full-screen black stage and message styling
├── image-data.js    # Source image embedded as a base64 data URL
├── portrait.js      # Turns the image into a list of pixel "points"
├── particles.js     # The particle system: physics, intro, drawing, effects
└── main.js          # Starts everything: canvas sizing, input, animation loop
```

The scripts load in this order: `image-data.js` → `portrait.js` → `particles.js` → `main.js`.

## Getting started

No installation needed.

1. Clone the repository:
   ```bash
   git clone https://github.com/souv-stack/eren-mikasa-pixel-art.git
   ```
2. Open the folder and double-click `index.html` to run it in your browser.

Optionally, serve it locally with the **Live Server** extension in VS Code, or with Python:

```bash
python -m http.server 8000
```
Then visit `http://localhost:8000`.

## Customising

Each script has a tuning section at the top that you can edit freely.

**`portrait.js`: how the portrait looks**

| Setting | What it does |
| --- | --- |
| `cellsAcross` | Pixels across the portrait (higher = sharper but slower) |
| `levels` | Number of grey shades (fewer = more posterised) |
| `dither` | 0 = flat bands, 1 = full ordered dithering |
| `refine` / `faceBox` | Extra sharpness for the faces |
| `scarfMix` / `scarfBoost` | How much red the scarf keeps |
| `hairWave` / `scarfWave` | How far the hair and scarf sway |

**`particles.js`: how it moves**

| Setting | What it does |
| --- | --- |
| `spring` / `damping` | How strongly pixels return home, and how bouncy they are |
| `swirl` | Sideways pull that makes pixels circle as they arrive |
| `starHold` / `introSpread` | Timing of the star sky and the release of the pixels |
| `push` / `pushRadius` | Cursor push strength and reach |
| `burstForce` / `burstReach` | Click blast strength and reach |
| `waveStart` | Seconds before the swaying begins |

## Disclaimer

Eren Yeager and Mikasa Ackerman are characters from *Attack on Titan* by Hajime Isayama. This is an unofficial, non-commercial fan project, and it is not affiliated with or endorsed by the creator or publishers. All rights to the characters and original artwork belong to their respective owners.

## Author

Made by [souv-stack](https://github.com/souv-stack).
