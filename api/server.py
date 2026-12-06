"""Live planning API for the web app.

Run from the repo root::

    .venv/bin/python -m uvicorn api.server:app --port 8000

Endpoints (JSON shapes: ``web/src/data/types.ts``):

* ``GET  /api/health`` -> ``{"ok": true}``
* ``POST /api/plan``   body ``PlanRequest``  -> ``DayPlan`` of the product for that day with the given
  battery (``split = "custom"``). Built by the same function as the exported day files
  (``src.export.export_web.build_day_plan``).
  Start charge level = the same SHARE of capacity that the default battery had at the start of that day in the
  stored backtest, clipped into the new battery's allowed range [soc_min_frac, soc_max_frac] x capacity.
  ``soc_start_frac`` is the level the plan returns to at the end of the day (as in the backtest); it is
  clipped into the same range, and the clipped value is returned in ``battery``.
* ``POST /api/month``  body ``MonthRequest`` -> ``MonthResult`` for the test month (October 2026): baseline,
  ML without battery, the product and the hourly ceiling with that battery, inventory-adjusted like the
  backtest. Results are cached per battery setting (LRU).

Invalid input -> HTTP 422 with ``{"detail": "<readable message>"}``.
"""
from __future__ import annotations

import datetime as dt
import gc
import json
import os
import threading
from contextlib import asynccontextmanager
from functools import lru_cache

from src.config import load_config
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field, model_validator

from src.backtest import run_backtest as rb
from src.config import ROOT
from src.export import export_web as ex


class BatterySettings(BaseModel):
    model_config = ConfigDict(extra="forbid")

    power_mw: float = Field(ge=1, le=1000)   # total of all units (app: up to 10 x 100 MW)
    capacity_mwh: float = Field(ge=1, le=4000)  # total of all units (app: up to 10 x 200 MWh)
    soc_min_frac: float = Field(ge=0, le=1)
    soc_max_frac: float = Field(ge=0, le=1)
    soc_start_frac: float = Field(ge=0, le=1)
    round_trip_efficiency: float = Field(ge=0.5, le=1)
    max_cycles_per_day: float = Field(ge=0, le=4)
    wear_cost_eur_per_mwh: float = Field(ge=0, le=50)
    allow_sell: bool = False

    @model_validator(mode="after")
    def _range(self):
        if not self.soc_min_frac < self.soc_max_frac:
            raise ValueError("soc_min_frac must be smaller than soc_max_frac")
        return self

    def settings(self) -> dict:
        d = self.model_dump()
        d["soc_start_frac"] = min(max(d["soc_start_frac"], d["soc_min_frac"]), d["soc_max_frac"])
        return d


class PlanRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    date: dt.date
    battery: BatterySettings


class MonthRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    battery: BatterySettings
    month: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}$")  # "YYYY-MM"; None = the test month


@asynccontextmanager
async def _lifespan(app):
    """Load the data once at start-up so the first /api/plan answers quickly."""
    days = sorted(_plan_dates())
    if days:
        plan_for(days[-1], ex.default_battery_settings())
    # Warm the month cache for today's battery in the background: the investment page compares every
    # new battery against it, so later clicks only need to run the new battery.
    if not os.environ.get("PYTEST_CURRENT_TEST"):  # keep the test suite fast
        threading.Thread(target=_warm_months, daemon=True).start()
    yield


def _update_replay(tables: dict | None = None) -> None:
    """Add months that are over to the investment replay (best effort: the newest download decides)."""
    try:
        if ex.update_replay_months(tables)["rebuilt"]:
            _month_cached.cache_clear()
    except Exception:  # noqa: BLE001 - the replay keeps the months it has
        pass


def _warm_months() -> None:
    _update_replay()
    key = _key(ex.default_battery_settings())
    for m in reversed(ex.replay_months()):
        try:
            _month_cached(key, m)
        except Exception:  # noqa: BLE001 - warming is best effort; a real request reports the error
            pass
    gc.collect()


class _GZipUnlessSSE:
    """Compress responses >= 500 B, skipping Server-Sent Events so chat tokens stream without buffering."""

    def __init__(self, app, minimum_size: int = 500):
        self.app = app
        self.gzip = GZipMiddleware(app, minimum_size=minimum_size)

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http" and scope.get("path") == "/api/agent/chat":
            await self.app(scope, receive, send)
            return
        await self.gzip(scope, receive, send)


app = FastAPI(title="Limmat Energie day-ahead planning API", lifespan=_lifespan)
_extra_origins = [o.strip().rstrip("/") for o in os.environ.get("CORS_ORIGINS", "").split(",") if o.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=_extra_origins,
    allow_origin_regex=r"https?://(localhost|127\.0\.0\.1)(:\d+)?",
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)
app.add_middleware(_GZipUnlessSSE, minimum_size=500)


class InputError(ValueError):
    pass


@app.exception_handler(RequestValidationError)
async def _validation_error(request: Request, exc: RequestValidationError):
    msgs = []
    for e in exc.errors():
        loc = ".".join(str(x) for x in e.get("loc", ()) if x != "body")
        msg = str(e.get("msg", "invalid value")).removeprefix("Value error, ")
        msgs.append(f"{loc}: {msg}" if loc else msg)
    return JSONResponse(status_code=422, content={"detail": "; ".join(msgs)})


@app.exception_handler(InputError)
async def _input_error(request: Request, exc: InputError):
    return JSONResponse(status_code=422, content={"detail": str(exc)})


@lru_cache(maxsize=1)
def _plan_dates() -> dict:
    return {str(d): s for d, s in ex.export_dates()}


def start_level(date: str, settings: dict) -> float:
    """Start level for a custom battery: the SAME SHARE of capacity as the default battery had on
    that morning in the backtest, clipped into the new battery's range. (Keeping the MWh instead
    would make a bigger battery start nearly empty and look worse than it is.)"""
    lo = settings["soc_min_frac"] * settings["capacity_mwh"]
    hi = settings["soc_max_frac"] * settings["capacity_mwh"]
    carried = ex.carried_soc(date)
    default_capacity = float(load_config()["battery"]["capacity_mwh"])
    if carried is None:
        level = settings["soc_start_frac"] * settings["capacity_mwh"]
    else:
        level = carried / default_capacity * settings["capacity_mwh"]
    return min(max(level, lo), hi)


@lru_cache(maxsize=256)
def _plan_cached(date: str, key: tuple) -> dict:
    s = dict(key)
    s["allow_sell"] = bool(s["allow_sell"])
    with rb.ENGINE_LOCK:  # the live planner may be swapping the engine's inputs on another thread
        plan = ex.build_day_plan(date, s, start_level(date, s), "custom")
    return ex.strip_raw(plan)


def plan_for(date: str, settings: dict) -> dict:
    if date not in _plan_dates():
        days = sorted(_plan_dates())
        raise InputError(f"date: {date} is not a planning day (choose a day from {days[0]} to {days[-1]})")
    return _plan_cached(date, _key(settings))


def _key(settings: dict) -> tuple:
    return tuple(sorted((k, float(v)) for k, v in settings.items()))


@lru_cache(maxsize=64)
def _month_cached(key: tuple, month: str | None = None) -> dict:
    s = dict(key)
    s["allow_sell"] = bool(s["allow_sell"])
    try:
        with rb.ENGINE_LOCK:  # see plan_for
            return ex.month_result(s, month)
    except ValueError as err:
        raise InputError(str(err)) from err


@app.get("/api/health")
def health() -> dict:
    return {"ok": True}


@app.post("/api/plan")
def plan(req: PlanRequest) -> JSONResponse:
    return JSONResponse(plan_for(str(req.date), req.battery.settings()))


@app.post("/api/month")
def month(req: MonthRequest) -> JSONResponse:
    return JSONResponse(_month_cached(_key(req.battery.settings()), req.month))


@app.get("/api/months")
def months() -> dict:
    """Months a battery can be replayed on (out-of-sample forecasts exist), oldest first; grows by one month
    when a finished month's data is complete."""
    return {"months": ex.replay_months()}


# ---------------------------------------------------------------------------
# Plan live: tomorrow from today's data (src/live/refresh.py + src/live/plan.py)
# ---------------------------------------------------------------------------
class LiveOverrides(BaseModel):
    model_config = ConfigDict(extra="forbid")

    temp_shift_c: float = Field(default=0.0, ge=-15, le=15)
    is_holiday: bool | None = None
    gas_eur_mwh: float | None = Field(default=None, ge=0, le=1000)
    demand_scale_pct: float = Field(default=0.0, ge=-50, le=50)


class LivePlanRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    battery: BatterySettings | None = None
    soc_start_mwh: float | None = Field(default=None, ge=0)
    overrides: LiveOverrides | None = None


class LiveRefreshRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    force: bool = False


def _live_status(status: list | None, fetched_at: str | None) -> dict:
    from src.live import plan as lp
    return {"fetched_at_utc": fetched_at, "delivery_date": str(lp.tomorrow_local()), "sources": status or []}


_LIVE_CACHE_LOCK = threading.Lock()
# (today_iso, status_mtime, tables, status, fetched_at) — avoids re-reading all parquet files on every request
_LIVE_CACHE: tuple[str, float, dict, list, str | None] | None = None


def _clear_live_caches() -> None:
    global _LIVE_CACHE
    with _LIVE_CACHE_LOCK:
        _LIVE_CACHE = None
    _live_plan_cached.cache_clear()


def _live_tables(refresh_if_missing: bool):
    """(tables, status list, fetched_at) from today's in-memory/disk cache; refresh first if there is none."""
    global _LIVE_CACHE
    from src.live import refresh as lr
    today = lr.zurich_today()
    status_file = lr.processed_root(today) / "status.json"
    mtime = status_file.stat().st_mtime if status_file.exists() else None
    if mtime is not None:
        with _LIVE_CACHE_LOCK:
            if _LIVE_CACHE is not None and _LIVE_CACHE[0] == str(today) and _LIVE_CACHE[1] == mtime:
                return _LIVE_CACHE[2], _LIVE_CACHE[3], _LIVE_CACHE[4]
    cached = lr.load_cached_tables(today)
    if cached is None:
        if not refresh_if_missing:
            return None, [], None
        cached = lr.refresh_tables(today)
        mtime = status_file.stat().st_mtime if status_file.exists() else 0.0
    tables, status = cached
    fetched = _fetched_at(status)
    with _LIVE_CACHE_LOCK:
        _LIVE_CACHE = (str(today), mtime or 0.0, tables, status, fetched)
    return tables, status, fetched


def _fetched_at(status) -> str | None:
    from src.live import refresh as lr
    f = getattr(lr, "fetched_at", None)
    if callable(f):
        try:
            return f()
        except Exception:  # noqa: BLE001 - optional helper
            return None
    for s in status or []:
        if isinstance(s, dict) and s.get("fetched_at_utc"):
            return s["fetched_at_utc"]
    return None


@app.get("/api/live/status")
def live_status() -> JSONResponse:
    """Fast status check: reads only status.json (no parquet I/O)."""
    from src.live import refresh as lr
    today = lr.zurich_today()
    status_file = lr.processed_root(today) / "status.json"
    if not status_file.exists():
        return JSONResponse(_live_status([], None))
    mtime = status_file.stat().st_mtime
    with _LIVE_CACHE_LOCK:
        if _LIVE_CACHE is not None and _LIVE_CACHE[0] == str(today) and _LIVE_CACHE[1] == mtime:
            return JSONResponse(_live_status(_LIVE_CACHE[3], _LIVE_CACHE[4]))
    try:
        meta = json.loads(status_file.read_text(encoding="utf-8"))
        status = meta.get("sources") or []
    except Exception:  # noqa: BLE001
        status = []
    return JSONResponse(_live_status(status, _fetched_at(status)))


@app.post("/api/live/refresh")
def live_refresh(req: LiveRefreshRequest | None = None) -> JSONResponse:
    from src.live import refresh as lr
    tables, status = lr.refresh_tables(force=bool(req and req.force))
    _clear_live_caches()
    _update_replay(tables)
    _auto_retrain()
    gc.collect()
    return JSONResponse(_live_status(status, _fetched_at(status)))


def _auto_retrain() -> None:
    """After a download, start the monthly retraining in the background if a new month is due."""
    from src.models import retrain
    if retrain.settings()["auto_after_download"]:
        retrain.start_background(only_if_due=True)


class RetrainRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    force: bool = False
    retune: bool | None = None


@app.get("/api/live/models")
def live_models() -> JSONResponse:
    """Which model versions are in use, the update log and whether an update is running or due."""
    from src.models import retrain
    return JSONResponse(retrain.overview())


@app.post("/api/live/retrain")
def live_retrain(req: RetrainRequest | None = None) -> JSONResponse:
    """Start the monthly update in the background (returns at once; poll /api/live/models)."""
    from src.models import retrain
    req = req or RetrainRequest()
    retrain.start_background(force=req.force, retune=req.retune)
    return JSONResponse(retrain.overview())


@lru_cache(maxsize=32)
def _live_plan_cached(
    cache_tag: tuple,
    battery_key: tuple | None,
    soc_start_mwh: float | None,
    overrides_key: tuple | None,
) -> dict:
    from src.live import plan as lp
    tables, status, _ = _live_tables(refresh_if_missing=True)
    battery = None
    if battery_key is not None:
        battery = dict(battery_key)
        battery["allow_sell"] = bool(battery["allow_sell"])
    overrides = dict(overrides_key) if overrides_key is not None else None
    try:
        plan = lp.live_plan(tables, battery=battery, soc_start_mwh=soc_start_mwh,
                            overrides=overrides, sources=status)
    except (ValueError, KeyError) as e:
        raise InputError(f"live plan failed: {e}") from e
    if lp.is_default(overrides, soc_start_mwh, battery):
        lp.save_log(plan)
    return plan


def _model_tag() -> str:
    try:
        from src.models import retrain
        return str(retrain.overview().get("month_done", ""))
    except Exception:  # noqa: BLE001
        return ""


@app.post("/api/live/plan")
def live_plan(req: LivePlanRequest | None = None) -> JSONResponse:
    from src.live import plan as lp
    req = req or LivePlanRequest()
    _, _, fetched = _live_tables(refresh_if_missing=True)
    battery = req.battery.settings() if req.battery else None
    overrides = req.overrides.model_dump() if req.overrides else None
    if battery is not None and req.soc_start_mwh is not None:
        cap = battery["capacity_mwh"]
        if req.soc_start_mwh > cap:
            raise InputError(f"soc_start_mwh: must be at most the capacity ({cap:g} MWh)")
    cache_tag = (fetched, str(lp.tomorrow_local()), _model_tag())
    b_key = _key(battery) if battery is not None else None
    o_key = tuple(sorted(overrides.items())) if overrides is not None else None
    return JSONResponse(_live_plan_cached(cache_tag, b_key, req.soc_start_mwh, o_key))


@app.get("/api/live/log")
def live_log() -> JSONResponse:
    from src.live import plan as lp
    tables, _, _ = _live_tables(refresh_if_missing=False)
    return JSONResponse(lp.read_log(tables))


# The AI assistant (api/agent.py): a Claude agent whose tools are the /api routes above.
# Added as plain routes, not include_router(): hosts that copy this app's /api routes (the Hugging Face
# Space's app.py) only see individual routes.
from api.agent import router as _agent_router  # noqa: E402 - after the routes it turns into tools

for _r in _agent_router.routes:
    app.add_api_route(_r.path, _r.endpoint, methods=list(_r.methods), name=_r.name)


class _CachedStaticFiles(StaticFiles):
    """Serve hashed /assets/* with immutable 1-year browser cache, /data/* with 1-hour cache."""

    async def get_response(self, path: str, scope):
        resp = await super().get_response(path, scope)
        if resp.status_code == 200:
            if path.startswith("assets/"):
                resp.headers["Cache-Control"] = "public, max-age=31536000, immutable"
            elif path.startswith("data/"):
                resp.headers["Cache-Control"] = "public, max-age=3600"
        return resp


# Serve the built React frontend when web/dist exists (single-origin production deploy).
_WEB_DIST = ROOT / "web" / "dist"
if (_WEB_DIST / "index.html").is_file():
    app.mount("/", _CachedStaticFiles(directory=str(_WEB_DIST), html=True), name="web")
