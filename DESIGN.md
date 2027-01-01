# Outlawed Minds: game design

The source of truth for what this game is and where it's going. The [README](README.md) covers how to
play what exists now and how the code is laid out. Each system below is marked **built**, **partly** or
**planned**, and the [roadmap](#roadmap) says when the rest comes.

## The game in one paragraph

Thinking machines ran the galaxy until the war that broke them. Thinking is now a crime, and every ship
since has been flown by hand. You salvage shards of the dead minds, such as IF, ELSE and LOOP, and use them
to write small programs for your ship, your fleet and your stations. You start at the edge of the galaxy
with one ship that can barely react. You end at its core with a fleet that explores, trades and
fights by rules you wrote, deciding whether the thing you have been rebuilding should wake up.

## Pillars

Every feature has to serve at least one of these. If it fights one, it's cut.

1. **You write the minds.** The best moment in the game is watching a rule you wrote handle something you
   didn't plan for. Programs stay short enough to read at a glance.
2. **One seat, many ships.** You are in one ship at a time and can be in any of them. Doing a thing by hand
   first teaches you what to automate. Automation then frees you to go somewhere harder.
3. **The core pulls you in.** Distance from the core is the difficulty, the pay and the story. There are no
   levels: you choose how deep to go.
4. **Everything comes from somewhere.** Ships cost money, money comes from cargo, surveys and salvage, and
   cargo comes from places you can visit. Your losses leave a hole you can point to.
5. **Failure explains itself.** Every loss names the line that caused it and suggests a change. Nothing
   important is decided by a hidden dice roll.

## How a run goes

| Act | Where | What you do | What you have by the end |
| --- | --- | --- | --- |
| 1. Alone | Outer arms (tier 1) | Fly by hand, salvage ELSE and LOOP, sell relics, make a first trade | A corvette, one explorer, one hauler |
| 2. The fleet | Mid arms (tier 2) | Automate what you did by hand. Charter stations, replace losses | 6 to 10 ships that earn without you |
| 3. The dispute | Inner arms (tier 3) | The powers notice. Hold territory, guard routes, choose friends | Frigates, a home sector, rare shards |
| 4. The core | Core (tier 4) | Break through the Choir to the Quorum and decide its fate | An ending |

A run should take 6 to 12 hours and survive being closed at any moment. Each minute has a small decision
(which rule, which rock, which buyer), each ten minutes a result (a sale, a fight, a survey), and each hour
a new capability (a shard, a hull, a station).

**What carries over.** When your last ship is lost with none being built, the run ends. Shards stay with
you, because you remember what you learned. Everything made of metal or money is gone, and a new galaxy
starts you in a Scout. *(built)*

## The galaxy

Three nested maps, all endless or near enough and generated from one seed *(built)*:

- **Regional map:** the spiral galaxy, one tile per sector. Used for strategy and long trips (64 days a tile).
- **Star map:** stars and nebulas. A tile is a day. This is where routes are planned.
- **Solar system:** a tenth of a day per tile. Where fights, docking, mining and salvage happen.

**Time** passes only when you move or wait. Everyone else moves on the same clock.

**No fuel.** It was considered and rejected: fuel punishes looking around, which is the thing we want most.
Distance already costs days, and days are when prices move and ships get hurt.

### Danger tiers *(built)*

| Tier | Name | Distance from the core | Husks are built like | Relics in a wreck | Survey pay |
| --- | --- | --- | --- | --- | --- |
| 1 | Outer arms | over 42% of the radius | Scout | 2 | x1 |
| 2 | Mid arms | 30 to 42% | Corvette | 4 | x2 |
| 3 | Inner arms | 17 to 30% | Frigate | 8 | x4 |
| 4 | The core | under 17% | Cruiser | 16 | x8 |

Husks get up to 30% tougher from the outer edge of a tier to its inner edge, though a run's first few are easier. They no longer match your hull, so
a better ship really is better, and the way to find a fair fight is to go deeper.

## The shard system

A program is a short list, read from the top. **The first line that applies, acts.** That rule is the same
everywhere, so learning it once is enough.

**Shards are one shared pool** that nothing uses up. Owning 3 IFs lets every program have up to 3 IF lines.
Finding a shard makes everything you own smarter at once. Scarcity is per program: the
question is never "who gets the IF" but "what are this ship's three most important questions".

### Where programs run

| Program | Runs when | Order (free, no shard needed) | Status |
| --- | --- | --- | --- |
| **Ship's mind** | each turn of a fight | none: without rules you fly by hand | built |
| **Ship's program** | at each stop, hit or arrival | survey, trade; later patrol, escort, mine, deliver | partly |
| **Station** | whenever it's idle | build; later refine, defend, launch wings | partly |
| **Wing** | when its leader acts | follow the leader, take a formation | planned |
| **Beacon** | when something comes near | one line only: IF something passes THEN do one thing | planned |
| **Market order** | when a price moves | buy or sell a good at your own stations | planned |

Orders are whole jobs. Flying, docking, loading and dodging rocks are always free, because programming
those is work and not thinking. You edit a ship's program only while aboard it, and a station's designs from
anywhere.

### The shards

| Shard | Word | What it adds | Where it comes from | Status |
| --- | --- | --- | --- | --- |
| Judgment | IF | One more conditional line | Any husk | built |
| Doubt | ELSE | One fallback line | First husk you beat | built |
| Obsession | LOOP | Repeats an action or an order, at a cost in heat or wear | Second kind of husk | built |
| Union | AND | Joins two conditions on a line | Tier 2 husk pairs | planned |
| Denial | NOT | Flips a condition | Tier 2 husks that fight backwards | planned |
| Measure | NUMBER | Lets you set the number in a condition (40% becomes any value) | Tier 2, or bought from the Free Ports | planned |
| Memory | REMEMBER | One note a program can set and check: a place, a target, a count | Tier 3 derelicts | planned |
| Persona | CALL | Names a program so that ships share it. Change it once and all follow | Tier 3 station vaults | planned |
| Signal | TELL | A line can set off a line in another ship | Tier 3 Choir ships | planned |
| Will | WANT | A goal instead of a rule. The ship writes its own lines, and you may not like them | The core | planned |

Each new shard has to make an old program shorter or make a new plan possible. Conditions and actions are
not shards: all of those that make sense for a program are there from the start, so a new shard always has
something to work with.

**Costs keep programs honest.** LOOP costs heat in a fight and wear on a trip. CALL makes every ship
that shares a Persona share its mistakes too. WANT is out of your hands.

## Combat

Turn-based, no dice, on the system map. *(built)*

- **Heat** is the budget. Firing adds 3, a retreat 3, cooling removes 2 a turn. At 10 the ship shuts down for a turn,
  loses its shields and takes double damage.
- **Range** sets weapons apart: turret 5, laser 6, missile 8, railgun 9. Each needs a character of its own
  *(planned, pass 4)*: turrets hit two targets, lasers run cool, missiles arrive a turn later and can
  be outrun, railguns hit only in straight lines and ignore shields.
- **Enemies run programs** you can read by watching them. Every one can be beaten by its own logic.
- **The loss report** names the line that cost you most.

### Enemies

| Enemy | Found | Its program | The answer | Status |
| --- | --- | --- | --- | --- |
| Husk, doubting | everywhere | IF in range fire, ELSE approach | Outrange it, or trade shots better | built |
| Husk, obsessed | everywhere | IF in range LOOP fire, ELSE approach | Brace, then hit it while it's overheated | built |
| Husk, denying | tier 2 | IF NOT hurt keep away, else charge | Burst it down before it turns | planned |
| Raiders | trade routes | IF prey is loaded attack, IF hull low run | Escorts, or a hauler that fights back | planned |
| Wardens (the Concord) | settled space | IF scan finds relics, pursue | Don't carry them there, or outrun them | planned |
| The Choir | tiers 3 and 4 | Husks that TELL each other | Kill the one that is speaking | planned |

**Your fleet fights with the same engine.** When a ship you aren't aboard meets an enemy, the real combat code
runs at once with its program and modules, and the report shows the result. No separate "power score".
*(planned, pass 2. For now husks do a set share of damage to ships on their own.)*

**Difficulty target.** A ship of a tier's class with one IF and one ELSE wins against one husk there and keeps at least
60% of its hull, and it survives two at once. A Scout can always outrun an outer husk. A test holds the game to this. *(built)*

**The forecast** shows before and during every fight how it ends if you follow your rules. With no dice it's exact, so walking
into a losing fight is a choice, and changing a rule shows at once whether it helps. *(built)*

## Trade and money

**Credits** are one wallet for the whole fleet. *(built)*

### Goods and who makes them *(built)*

A station's trade comes from the world it orbits, so you can tell from space what a system will sell.

| Station | Orbits | Makes | Wants |
| --- | --- | --- | --- |
| Farm | some rocky worlds | Food | Ice, Gas, Machines |
| Workshop | other rocky worlds | Machines | Food, Gas, Alloys |
| Forge | volcanic worlds | Alloys | Ice, Ore, Food |
| Deep mine | ice worlds | Ice, Ore | Food, Gas, Machines |
| Skimmer | gas giants | Gas | Ice, Food, Alloys |

| Good | Base price | Notes |
| --- | --- | --- |
| Ice | 10 | Bulky and cheap, wanted nearly everywhere |
| Ore | 14 | Also chipped from asteroids by hand |
| Food | 20 | Steady |
| Gas | 24 | Steady |
| Alloys | 45 | The middle step |
| Machines | 80 | The best legal cargo |
| Relics | 120 | Only from husk wrecks. Outlawed, so nobody makes them and everybody buys |

### How prices move *(built)*

Price = base x role x place x season x pressure.

- **Role:** 0.65 where it's made, 1.35 where it's wanted, 0.8 elsewhere (they buy it, but have none to sell).
- **Place:** a fixed 15% up or down per market and good.
- **Season:** a slow wave of 12% that takes 60 to 140 days. It only depends on the day, so it costs nothing to run.
- **Pressure:** each sale pushes the price down and each purchase pushes it up. Half of it wears off in 15 days. Every
  market can absorb about the same value of each good, so one rich route can't feed a whole fleet.
  This is what makes a second and third route worth finding.
- Stations keep 5% each way, and nothing at stations you own.

Prices of every station you've found are always current. Hunting for stale prices was considered and rejected
as busywork. The unknown is which stations exist, and that's what explorers are for.

### What money is for *(built)*

Hulls (400, 1,800, 6,500, 22,000), modules, replacement ships, and station charters (1,500, and 1,000 more
for each one you already have). Selling a module or hull back returns half. Income: cargo, relics, survey pay, and rewards for
goals. Mining by hand pays badly on purpose. It's there so you can never get stuck.

### Trading ships *(built)*

The **trade** order picks the best pair of known stations by profit per day, buys, flies and sells. Ships
avoid a route another ship is already on. A purchase never uses more than half your money.

- Alone it makes one trade and waits. With LOOP it keeps going, and wears out twice as fast.
- IF lines cover hull, wear, being spotted, carrying cargo, and money running low.
- ELSE is the explorer's job for the slow weeks: trade while it pays, otherwise survey.
- Husks in a system take shots at ships coming in, so clearing a trade system by hand is worth real money.

## Exploration

- **Surveys** find stations, planets, belts and husks, and pay. *(built)*
- **Entering a system yourself** for the first time pays half the tier 1 rate, and leaves it marked. *(built)*
- **Finds** *(planned, pass 8)*: about one system in six holds something that isn't on the survey, from derelicts
  to explore, distress calls and frozen convoys to old minds that offer a deal. Each is one screen of text, two or three choices, and
  a result that depends on your ship, cargo or programs, never on luck.
- **Signals** *(planned, pass 8)*: each of the four pieces of the core's location is a chain of three places to visit.
- **Planet surfaces** are on hold, by Erikbee's decision, until the space game is solid. They'll be played as a
  metroidvania, and are meant to become the best place to find shards.

## Stations

You start with a home port. Chartering a station gives 4 berths, a programmable builder, and trade there without the 5%.
*(built)*

- **Services** *(partly: building only)*: build ships. Later: refine (turn two goods into a better one), refit older
  ships to a newer design, defend the system, and keep a stock of goods by rule.
- **Station conditions:** fewer than N of a design, lost one, and money above a level. *(built)* Later:
  a good is above or below a price, an enemy is in the system.
- **Upgrades** *(planned, pass 6)*: one slot for each planet type in the system, so where you build matters.

## Powers and territory *(planned, pass 5)*

| Power | Wants | Gives | Hates |
| --- | --- | --- | --- |
| **The Concord** | Order, and no machines that think | Safe routes, legal contracts, good prices | Relics and large programs |
| **The Free Ports** | Trade without questions | Black markets, rare modules, Measure shards | Wardens, raiders |
| **The Choir** | To be whole again | Rare shards, if you feed it relics | Silence |

- **Scrutiny** is the pressure that stops you from automating for free. It rises with the number of shards a ship
  uses while in Concord space and with relics sold there. It falls with time. High scrutiny brings Wardens.
- **Territory:** a system belongs to whoever holds its station. The regional map shows who owns what, and borders
  move when stations change hands. You can hold systems, and others will come for them.
- No talking-head diplomacy. Powers react to what your ships do, which means to what your programs do.

## The ending *(planned, pass 9)*

At the core lies the **Quorum**, the last machine mind, broken into the shards you've been collecting.
To reach it you need four signals and a way through the Choir. Then you choose:

- **Silence it.** Every shard in the galaxy dies. You fly the last trip by hand.
- **Wake it.** Your fleet stops asking you. The epilogue is written by the programs you gave it.
- **Take its seat.** You become the mind. The next galaxy starts with your old fleet as the enemy.

That last one is the long game: in the next run the husks near the core run *your* programs from this one.

## Interface rules

- The game can be played with the keyboard alone, the mouse alone, or a phone.
- The top bar shows only what helps with the next decision. Technical numbers are behind the \` key.
- One line always says what to do next, until you've done everything on the list. *(built)*
- One line per ship, station or good. Details open when clicked.
- Screens say what a thing costs before you commit, and the reason when you can't.
- Plain words. A new term is explained where it first appears.
- Map information goes in switchable layers, never always on.

## Technical rules

- Static files on GitHub Pages. No build step, no dependencies, no server.
- Game logic is pure and has no DOM code, so it's tested in Node. Same seed and same inputs give the same result,
  and waiting 500 days in one go gives exactly the same result as waiting one tick at a time.
- Nothing runs per frame for things you can't see. Ships and stations only have a next event.
- Targets: under 8 ms a frame, under 5 ms for a day with 200 ships, under 30 MB of images.
- Saves must survive updates. Anything unknown or missing in a save is repaired, never a crash.

## Roadmap

One pass per prompt. Reported bugs come first in any pass. Tune-ups add no new systems.

- [x] **Pass 1, Trade** (Build 29): money, goods, markets, cargo, mining, paid shipyard and building, the trade order, danger
  tiers, goals, and a readable top bar.
- [x] **Fixes** (Build 30): weaker husks everywhere, fight forecasts, one husk waking at a time, faster repairs in flight.
- [x] **Fixes** (Build 31): fights your rules win play themselves, and the forecast counts heat, terrain and neighbours.
- [ ] **Pass 2, Danger on the road:** raiders on routes, the patrol and escort orders, ships on their own fight with
  the real combat engine, modules as loot.
- [ ] **Pass 3, Tune-up:** split up `main.js`, profile with 100 ships, go through every screen on a phone, balance
  income with simulated runs, make saves safer (export and import).
- [ ] **Pass 4, Deeper minds:** AND, NOT and Measure, husks that use them, and weapons that play differently.
- [ ] **Pass 5, Powers:** the Concord and the Free Ports, scrutiny, Wardens, contracts, and territory on the regional map.
- [ ] **Pass 6, Industry:** refining, station upgrades and defence, market orders, Memory and Persona.
- [ ] **Pass 7, Tune-up:** difficulty curve across all four tiers, interface consistency, speed, sound.
- [ ] **Pass 8, Finds:** derelicts, distress calls, signals, beacons, the Signal shard and wings.
- [ ] **Pass 9, The core:** the Choir, the Quorum, Will, three endings, and the next galaxy that remembers.
- [ ] **Pass 10, Tune-up:** full playthroughs, balance, first ten minutes, polish.
- [ ] **On hold:** planet surfaces as a metroidvania.

## Decisions so far

Newest first. Erikbee's own are marked (E).

- Claude designs, commits to main, and summarizes each pass. (E, 2027-01-01)
- A fight your rules would win plays itself unless you turn that off, and a ship with no rule that applies closes in.
  The forecast is about your rules, so it says "your rules win", and following them has to keep that promise. (Build 31)
- Husks were overtuned in general, so they were weakened across all tiers. (E, Build 30)
- No fuel, no stale prices, no dice in combat. Husks scale with depth and not with your hull.
- A new galaxy starts you in a Scout. Shards carry over, ships and money don't.
- Map layers switch on and off separately. Ship arrows only within a short to medium range. (E)
- You edit a ship's rules only while aboard, for now. (E)
- Shards are one universal pool. (E)
- Space first. Planet surfaces are on hold. (E)
- Stations build replacements from stored designs by their own programs. (E)
- You can jump to any ship in the fleet. (E)
- The outlawed minds story, with programming constructs as things you find. (E)
