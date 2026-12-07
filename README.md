# SNAKEVERSE — Next-Generation Browser Snake Gaming Universe

A full-stack, real-time online multiplayer and single-player browser arcade platform built with **TypeScript**, **React**, **Vite**, **HTML5 Canvas**, **Web Audio API**, **Node.js**, **Express**, and **Socket.IO**, with optional **PostgreSQL** & **Redis** persistence for production scaling.

## Features

- **7 Playable Game Modes**
  1. **Classic Snake** — Grid-based Google Snake inspired gameplay with Small/Medium/Large boards, Chill/Normal/Fast/Hyper speeds, Solid or Wrap-Around walls, and Pillars/Maze/Scattered obstacles.
  2. **Snake.io Arena** — Authoritative 25Hz Socket.IO online multiplayer (up to 50 players/room), dropped food orbs on elimination, boost trade-off, live leaderboard, spectator mode, and dynamic Arena Events (`Food Frenzy`, `Golden Rush`, `Power Surge`, `Magnet Storm`).
  3. **Battle Royale** — Large survival arena with shrinking danger zone phases, supply drops, auto-spectator on elimination, and last-snake-standing victory.
  4. **Team Snake** — Red vs Blue cooperative scoring, friendly-fire protection, team-wide power-up buffs, and match timer.
  5. **Friends Only** — Create private rooms with 6-character invite codes, customizable mode, map, arena size, and player limit.
  6. **Infinite Snake** — Continuous 360° survival with escalating speed and dynamically spawning obstacles.
  7. **Challenge Mode** — Daily challenges, Time Trials, Special Missions, and Weekly Cosmic Cup tournament runs.
- **8 Unique Map Worlds**: Classic Grid, Neon Cyber Arena, Lava World, Ice World, Jungle Arena, Space Arena, Candy World, Retro Arcade.
- **Progression & Customization**: XP & Levels, Coins, Daily Rewards, Achievements, Missions, Match History, Global & Friends Leaderboards, Custom Snake Skins, Trails, Food Skins, and Custom Chroma Color Pickers (zero pay-to-win).
- **Procedural Audio**: Web Audio API synthesizer for eating, power-ups, boost, collisions, victory fanfare, UI clicks, and ambient synthwave loop with mute and volume sliders.

## Quick Start (Local Development)

```bash
npm install
npm run build
npm run dev
```

- Frontend Dev Server: `http://localhost:5173`
- Authoritative Multiplayer Server: `http://localhost:3001`

## Production & Docker Deployment (PostgreSQL + Redis)

```bash
docker compose up --build
```

Or run the built production server directly (`npm run build && npm start`), which serves both the REST/Socket.IO backend and the compiled Vite frontend bundle on port `3001`.
