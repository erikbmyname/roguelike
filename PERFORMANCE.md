# Performance notes

Measured in headless Chrome (software rendering, no GPU) at 1600x900, Build 11 vs Build 12.
"Move" is one step per frame; "idle" is a redraw with nothing moving (the star twinkle).

| Screen, zoom | Frame before | Frame after | drawImage calls per frame |
| --- | --- | --- | --- |
| Star map, zoom 4, move | 1.95 ms | 0.47 ms | 1,177 → 222 |
| Star map, zoom 1, move | 41.8 ms | 0.7 ms | 17,932 → 30 |
| Star map, zoom 1, idle | 39.7 ms | 0.06 ms | 17,933 → 29 |
| Regional map, zoom 1, move | 36.8 ms | 0.38 ms | 17,890 → 23 |
| Giant system, zoom 4, move | 2.25 ms | 0.79 ms | 1,175 → 189 |
| Giant system, zoom 1, move | 36.8 ms | 0.4 ms | 17,891 → 31 |

JavaScript heap stays around 1.5 to 3 MB on every screen. Image memory (painted chunks and
body sprites) is shown live in the HUD; it's about 1 to 2 MB at zoom 4 and up to about 15 MB
fully zoomed out, and is released when chunks scroll away or you switch screens.

## What changed

1. **Chunks are painted once.** Each loaded 32x32 chunk is rendered into its own 256x256
   canvas the first time it's seen; frames draw those few canvases instead of every tile.
   The pixels are built in a plain `Uint32Array` from cached sprite pixels and uploaded with
   one `putImageData`, which is much faster than a thousand small `drawImage` calls.
2. **Painted chunks are dropped early.** A chunk's canvas is freed once it's more than one
   chunk off screen (its tile data lives a little longer), and all canvases of a screen are
   freed when you leave it.
3. **Twinkling only touches stars.** Each chunk keeps a list of its background-star tiles, so
   the twinkle redraws a handful of tiles. It's skipped when zoomed out to 1-2 px per sprite
   pixel and while the tab is hidden.
4. **Redraws are batched** with `requestAnimationFrame`, so several updates in one frame cost
   one draw.
5. **Chunk unloading** only runs when the ship enters a new chunk or the zoom changes.
6. **Big body sprites are painted ahead of time** while the browser is idle, when a planet or
   star comes within 40 tiles of the screen, so it's usually ready before it scrolls in.
7. **The minimap is baked** into a canvas when it changes; frames just copy it and draw the
   ship's marker.
8. The game canvas is opaque (`alpha: false`), which saves the compositor a blend.

## Remaining spikes

- Crossing into a new column of chunks at zoom 1 paints 4 to 7 chunks at once (about 15 to 25
  ms in software rendering, less with a GPU).
- Flying straight onto a star that appears without warning (for example right after entering
  a system next to it) paints its sprite on the spot: about 40 ms for a giant, once.

Both could be smoothed further by painting the next ring of chunks during idle time and by
moving sprite painting into a Web Worker with `OffscreenCanvas`.

## Combat (Build 18)

Ships sit in a grid of 8x8-tile cells, so finding a target only checks cells within 13 tiles.
Movement looks at the 8 neighbouring tiles and never searches for a path. Sleeping husks cost
nothing. Rules run once per turn, never per frame.

Measured in Node, every ship awake with 10 rules plus an ELSE, one full turn for all ships:

| Ships | Median turn |
| --- | --- |
| 100 | 0.09 ms |
| 500 | 0.7 ms |
| 1,000 | 1.7 ms |

## Self-flying ships (Build 20)

Ships that fly themselves are handled only when their next event is due, never per frame or per
tile. Measured in Node: 200 explorers took 0.12 ms per game day on average, and 2.3 ms at worst.

## Trading ships (Build 29)

Measured in Node: 200 trading ships that know 184 markets took 1.1 ms per game day on average. Choosing a route compares the
14 nearest markets, and markets have no events of their own. A star map frame stayed at about 0.5 ms.
