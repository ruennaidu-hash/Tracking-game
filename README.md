# Multiple Object Tracking (MOT)

A browser-based Multiple Object Tracking experiment, the moving-dots test of visual attention and spatial working memory (Pylyshyn & Storm, 1988) that Green & Bavelier (2006) used to compare action-video-game players with non-players.

## Running it

It is a static page with no build step and no dependencies. Open `index.html` in a browser, or serve the folder:

```sh
python3 -m http.server 8000   # then visit http://localhost:8000
```

It works with a mouse or a touch screen.

## Trial structure

1. **Setup**: identical dots appear (4–20, default 10).
2. **Target selection**: the targets flash orange with a ring for the cue duration.
3. **Tracking**: all dots turn the same colour and move at constant speed with randomly drifting headings, bouncing off the walls and each other (or passing through each other, if you turn bounce off).
4. **Recall**: the dots freeze. Select exactly as many dots as there were targets, then press **Submit**.
5. **Feedback**: green = correct, dashed orange = missed target, red ✕ = wrong pick.

Keyboard: `Space` next trial · `Enter` submit · `Esc` quit.

## Settings

| Setting | Range | Notes |
|---|---|---|
| Total dots | 4–20 | |
| Targets | 1–8 | Always fewer than the total |
| Speed | 0.05–0.8 | Arena widths per second, so it is the same on any screen size |
| Tracking duration | 2–20 s | |
| Cue duration | 0.5–5 s | |
| Trials | 1–40 | |
| Bounce | on/off | Elastic collisions, or dots pass through each other |
| Adaptive staircase | on/off | 2-down/1-up on speed (×1.15 steps), which converges on about 70.7% perfect trials |

The **Speed threshold** preset (24 adaptive trials) estimates the fastest speed at which you can track 4 of 12 dots.

## Measures

- **Accuracy**: mean proportion of targets correctly identified.
- **Perfect trials**: trials where every target was found.
- **Targets tracked (K)**: a guessing-corrected estimate of how many targets were actually tracked. It assumes *m* targets are tracked perfectly and the remaining picks are random among the *N − m* other dots, so expected hits = *m* + (*n − m*)² / (*N − m*), which is solved for *m*.
- **Speed threshold** (adaptive mode): the geometric mean of the staircase speeds at reversal points, dropping the first two.
- **Response time**: time from freeze to submit.

You can download each session's trial data as CSV. A summary of each session is saved in the browser's local storage (see **History**).

## Files

- `index.html`: markup and screens
- `styles.css`: styling
- `app.js`: simulation, rendering, trial logic, scoring and storage
