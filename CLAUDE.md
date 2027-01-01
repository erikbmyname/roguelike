# Working on this game

- **Claude is the designer.** Erikbee asked on 2027-01-01 to step back from design. Decide the design
  yourself, from the big picture to the details, and keep [DESIGN.md](DESIGN.md) as the source of truth.
  Change it whenever the game or the plan changes. Erikbee mostly reports bugs, and now and then asks for
  a bigger change of direction. What Erikbee asks for wins over anything in DESIGN.md.
- **Work in passes.** Each prompt is one pass of the roadmap in DESIGN.md. Bugs Erikbee reports come first.
  Roughly every third pass is a tune-up: debugging, speed, balance and interface, with no new systems.
- **Commit to main without asking** once it's tested. The live site is built from main, and it's the only
  place Erikbee can see the game. Never present work that isn't on main.
- **End every pass with a summary** of what was accomplished, in plain words, with the build number.

Before committing:

1. `node --test` passes. Game logic lives in files without DOM code so that it can be tested.
2. Play the change in a real browser (Chromium with Playwright), and look for errors in the console.
3. Old saves still load. Erikbee has one in the browser.
4. `sh tools/bump-build.sh`, then update README.md (what exists now) and DESIGN.md (tick the roadmap).

There is no build step and there are no dependencies. Keep it that way.
