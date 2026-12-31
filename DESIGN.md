# Design plan

Where the game is heading. The [README](README.md) covers what exists now.

## Settled

- **Outlawed minds.** Thinking machines were destroyed. IF, ELSE, LOOP and later constructs are
  shards of them that you find and fit to ships.
- **You fly one ship at a time and can jump to any other** (Build 21). The rest fly themselves on big
  orders and a few shards. The run ends when the last one is lost.
- **Shards are one shared pool** (Build 24). Every ship and station can use all the shards you own at the
  same time, so they are never moved around, waited for or lost with a ship. How many you own is the
  limit on each program.
- **You edit a ship's rules only while aboard it**, to keep the screen simple. For now: whether to allow
  it from anywhere is undecided.
- **Space comes first.** The planets below are on hold until the space game is solid.
- **Order of work:** explorer first (Build 20), then trade, then patrols.
- **Planets will be played as a metroidvania, and they are where you find shards.** On hold.

## What the planet plan means for the code (on hold)

- Shards come from husk wrecks for now (`shardFrom` in `husks.js`). When planets arrive, they become
  the source, and what husks drop needs a new decision.
- All shards go into one pool, `mind.shards` in the saved progress, whatever their source. A planet
  only has to add to it.
- "Land on ..." already appears over planets and moons, in `currentAction` in `main.js`. That's where
  the planet screen would open.

## Open questions about planets (on hold)

- Do husks still drop shards, or something else, such as ship modules?
- Do explorers report which planets hold shards? That would tie the fleet to the planets.
- Which abilities open up new areas, and do shards themselves act as those abilities?
- Do gas giants, which have no surface, get something different?

## More map layers

The maps have switchable layers (`src/layers.js`), with your ships as the first. Ideas for later:

- Resources, once there are any.

## Next for self-flying ships

- **Trade** needs cargo, prices and docking.
- **Patrols** need self-flying ships to fight with the combat rules.
- **More constructs:** AND/OR, a Memory shard, and a Persona shard that lets several ships share one
  set of rules.
- **"Follow that ship"** as a free order, so one smart ship can lead others.

## Next for stations

Stations build ships (Build 23). That is an entry in `SERVICES` in `stations.js`, so more can be
added the same way:

- **Build costs.** Ships only cost time and berths until there are resources.
- **More services:** refitting docked ships to a newer design, calling in worn ships, trade.
- **Claiming** a station is free. It could need the husks there cleared, or a payment.
