# Web app

The tool a Limmat Energie employee uses every morning: tomorrow's forecast and bids, and what a new battery would
be worth. Built with [Bun](https://bun.sh), React and TanStack (Router, Query, Table). Charts are
plain SVG with d3 scales.

## Run it

From the project folder, once:

```bash
.venv/bin/python -m src.export.export_web   # writes the data files to web/public/data/
cd web && bun install
```

Then:

```bash
bun run start    # planning service (port 8000) + web app, open http://localhost:5173
```

or separately: `bun run api` (the Python service) and `bun run dev` (the web app).

### Without Bun (npm only, Windows, macOS, Linux)

Once, in `web/`: `npm install`. Then two terminals, both in `web/`:

```bash
npm run api    # the planning service on port 8000
npm run dev    # the web app, open http://localhost:5173
```

`npm run api` picks `.venv\Scripts\python.exe` on Windows and `.venv/bin/python` elsewhere
(`scripts/api.mjs`). `npm start` runs both in one terminal. To start the service by hand from the project folder:

```bash
.venv\Scripts\python -m uvicorn api.server:app --port 8000   # Windows
.venv/bin/python -m uvicorn api.server:app --port 8000       # macOS / Linux
```

## The two tabs

Both tabs need the planning service (`api/server.py`). If it is not running, the app says so and shows the command.

- **Predict tomorrow** (`src/routes/Predict.tsx`): reload today's data, set the battery and optional adjustments, see
  tomorrow's demand and price forecast, download the bids as CSV, and see past results. Calls `/api/live/status`,
  `/api/live/refresh`, `/api/live/plan`, `/api/live/log` and `/api/live/models`.
- **Battery investment** (`src/routes/Invest.tsx`): what a new battery would save, the investment, break-even and
  net gain, replayed on every finished month from October 2025 (yearly saving = average month × 12). Months after
  October 2026 are added once they are over and their data is in (`src/live/replay.py`, run after each data
  download and at start-up). Below it, replay one past day: forecast against what really happened. Calls
  `POST /api/month` (with `month`), `GET /api/months` and `POST /api/plan`.

The method, the models, the results and the limits are in one standalone page, `public/how_it_works.html`
(linked from the top bar). Rebuild it after a new export with `python web/scripts/build_how_it_works.py`.

## Build a static site

```bash
bun run build      # type-check + build into web/dist/
bun run preview    # serve the build on http://localhost:4173
```

`web/dist/` can be put on any static file host. Routes use the `#/` style, so no server rewrites are needed.

## Where things are

| Path | What |
|---|---|
| `src/data/types.ts` | the data contract: every JSON shape the Python exporter writes |
| `src/data/api.ts` | loading the JSON files and calling the planning service (TanStack Query) |
| `src/main.tsx` | the frame and the two routes (TanStack Router) |
| `src/routes/` | one file per page |
| `src/charts/DayRail.tsx` | the day at a glance: decision, price, battery, charge level, demand on one time axis |
| `src/charts/Charts.tsx` | line, bar, stacked column and heat-map charts |
| `src/ui/Kit.tsx` | panels, key numbers, switches and other small building blocks |
| `src/styles.css` | colours, type and layout (dark theme) |
| `public/data/` | exported data (regenerate with `python -m src.export.export_web`) |

Colours mean the same thing everywhere: blue = energy stored, amber = energy used from the battery, violet = price,
mint = demand forecast, green = money saved, thin grey line = what really happened.
