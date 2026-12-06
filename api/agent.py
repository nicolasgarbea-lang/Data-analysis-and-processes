"""The app's AI assistant: a Claude agent that can call every planning API of this service.

Endpoints (mounted by ``api/server.py``):

* ``GET  /api/agent/status`` -> ``{"configured": bool, "model": str}``
* ``POST /api/agent/chat``   body ``{"session_id": str | None, "message": str, "page": str | None}``
  -> ``text/event-stream``. One JSON object per ``data:`` line, ``type`` one of:
  ``session`` (id), ``thinking``, ``text`` (delta), ``tool_start`` (id, name, title, input),
  ``tool_end`` (id, ok, summary), ``action`` (page, date, label), ``visual`` (id, title, html, height),
  ``error`` (message), ``done``.
* ``POST /api/agent/reset``  body ``{"session_id": str}`` -> forgets that conversation.

How it works: the agent loop runs here (Messages API, streamed, manual loop). Its tools are built
from this service's own OpenAPI schema, so every ``/api/*`` route is a tool automatically, and a tool
call is executed by sending that exact request to the FastAPI app in-process (same validation, same
results as the web app). Two more tools read the app's static data files and point the user to a
page. The API key comes from the ``ANTHROPIC_API_KEY`` environment variable (a Space secret).
"""
from __future__ import annotations

import datetime as dt
import html
import json
import os
import queue
import re
import threading
import time
import uuid
from functools import lru_cache
from typing import Any, Literal
from zoneinfo import ZoneInfo

from fastapi import APIRouter
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, ConfigDict, Field

from src.config import ROOT

MODEL = os.environ.get("AGENT_MODEL", "claude-opus-5-5")
EFFORT = os.environ.get("AGENT_EFFORT", "medium")
MAX_TOKENS = 32000
MAX_STEPS = 30  # model calls per user message; a guard against runaway loops on a public demo
MAX_RESULT_CHARS = 100_000  # a tool result longer than this is cut, and the model is told so
MAX_MESSAGES_PER_HOUR = int(os.environ.get("AGENT_MAX_MESSAGES_PER_HOUR", "120"))  # all users together
SESSION_TTL_S = 6 * 3600
MAX_SESSIONS = 500
TZ = ZoneInfo("Europe/Zurich")

router = APIRouter()


# ---------------------------------------------------------------------------
# Tools
# ---------------------------------------------------------------------------
# Plain-language descriptions for the routes; a route that is not listed still becomes a tool,
# described by its docstring.
ROUTE_HELP: dict[tuple[str, str], tuple[str, str]] = {
    ("GET", "/api/health"): ("Check the service", "Returns {ok: true} when the planning service is up."),
    ("GET", "/api/live/status"): (
        "Check today's data",
        "Status of today's downloaded market and weather data (14 sources): when it was fetched, which "
        "sources are up to date, and the delivery date being planned (tomorrow). Does not download anything.",
    ),
    ("POST", "/api/live/refresh"): (
        "Download today's data",
        "Downloads today's data from all 14 sources (Zurich demand, Swiss and neighbour prices, weather "
        "forecasts, gas, CO2, EUR/CHF ...). SLOW: 1 to 3 minutes. Only needed when the status shows the data "
        "is missing or old, or the user asks. force=true re-downloads even if today's data is cached.",
    ),
    ("POST", "/api/live/plan"): (
        "Plan tomorrow",
        "The main 'Predict tomorrow' result: forecasts tomorrow's Zurich demand (MW) and Swiss day-ahead price "
        "(EUR/MWh) for six 4-hour blocks with likely ranges (q10-q90), plans the battery hour by hour and "
        "returns the bids, the energy to buy, the expected cost (CHF) and the battery saving. All fields are "
        "optional: send {} for the standard plan. 'battery' replaces the standard 20 MW / 40 MWh battery; "
        "'overrides' are what-if changes (temp_shift_c: warmer/colder in degrees C; demand_scale_pct: demand "
        "+/- %; gas_eur_mwh: gas price; is_holiday: force a holiday or working day); soc_start_mwh: battery "
        "level at midnight. If today's data is missing it is downloaded first (slow).",
    ),
    ("GET", "/api/live/log"): (
        "Past plans",
        "Plans made on earlier days with what really happened when known: per block the forecast and actual "
        "demand and price, and the energy bought and expected cost.",
    ),
    ("GET", "/api/live/models"): (
        "Model versions",
        "Which demand and price model versions are in use, the monthly update log, and whether an update is "
        "running or due.",
    ),
    ("POST", "/api/live/retrain"): (
        "Update the models",
        "Starts the monthly model update in the background (retrains the demand and price models on a rolling "
        "window of recent data). Returns at once; poll the model versions to see progress. Takes several "
        "minutes and uses the server heavily: only when the user asks for it or an update is due and they agree.",
    ),
    ("POST", "/api/plan"): (
        "Replay a past day",
        "Replays one past day (a day of the September/October 2026 evaluation period) with a given battery: "
        "the forecast made the morning before against what really happened, hour by hour, the battery's "
        "actions and what it saved that day. 'battery' needs all its fields (use the standard values for "
        "the ones the user did not mention).",
    ),
    ("POST", "/api/month"): (
        "Replay a month",
        "Plans and settles every day of one finished month with a given battery, against the real prices and "
        "demand: cost without any model (baseline), with the forecasts but no battery, with this battery, and "
        "with perfect foresight (ceiling). battery_value_chf is what the battery saved that month. 'month' is "
        "'YYYY-MM' (list them with the months tool); omitted = October 2026. Used by the Battery investment "
        "page: yearly saving = average month x 12.",
    ),
    ("GET", "/api/months"): ("Months available", "The finished months a battery can be replayed on, oldest first."),
}

DATA_FILES = {
    "meta.json": "company, standard battery, gate closure time, the list of past days that can be replayed",
    "models.json": "model comparison and accuracy per split, input importance",
    "backtest.json": "backtest results: savings by strategy, by month, bootstrap ranges, penalty sensitivity",
    "method.json": "method details shown on the How it works page",
    "drivers.json": "what drives the forecasts (input groups and top inputs)",
}

PAGES = {
    "predict": "#/",
    "battery": "#/battery",
    "assistant": "#/assistant",
    "how_it_works": "how_it_works.html",
}

APP_TOOLS: list[dict] = [
    {
        "name": "read_app_data",
        "description": (
            "Reads one of the app's static data files (the numbers behind the How it works page and the "
            "evaluation). Files: " + "; ".join(f"{k}: {v}" for k, v in DATA_FILES.items())
            + ". Also 'days/YYYY-MM-DD.json' for a stored past day (dates listed in meta.json)."
        ),
        "input_schema": {
            "type": "object",
            "properties": {"file": {"type": "string", "description": "e.g. 'backtest.json' or 'days/2026-10-15.json'"}},
            "required": ["file"],
            "additionalProperties": False,
        },
    },
    {
        "name": "show_in_app",
        "description": (
            "Gives the user a button that opens a page of the app, so they can see the result there. Pages: "
            "'predict' (Predict tomorrow: tomorrow's forecast, bids, battery plan), 'battery' (Battery "
            "investment: replay a new battery on past months; with 'date' it also opens 'Replay a past day' "
            "on that day), 'how_it_works' (the method and the test results). Use it after explaining "
            "something the user can look at."
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "page": {"type": "string", "enum": ["predict", "battery", "how_it_works"]},
                "date": {"type": "string", "description": "YYYY-MM-DD, only for page 'battery' (a replayable past day)"},
                "label": {"type": "string", "description": "Button text, a few words, e.g. 'See tomorrow's bids'"},
            },
            "required": ["page", "label"],
            "additionalProperties": False,
        },
    },
    {
        "name": "render_visual",
        "description": (
            "Renders an interactive HTML/SVG/CSS visual (charts, comparisons, block schedules, KPI cards, diagrams) "
            "directly inside the chat in a sandboxed browser frame. Use this whenever data has a trend, comparison, "
            "hourly/block profile, or whenever the user asks for a chart or visual — NEVER draw ASCII/Unicode bar charts. "
            "Must be self-contained (inline SVG, CSS, optional vanilla JS for hover tooltips; no external CDN links or fetch calls)."
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "title": {"type": "string", "description": "Short chart title shown in the card header"},
                "html": {
                    "type": "string",
                    "description": (
                        "Self-contained HTML/SVG/CSS snippet (or full document). Use clean SVG charts with axes, "
                        "values, and optional hover tooltips, styled to match the app's light theme and palette."
                    ),
                },
                "height": {
                    "type": "integer",
                    "minimum": 140,
                    "maximum": 760,
                    "description": "Suggested initial height in pixels (auto-resizes to fit content).",
                },
            },
            "required": ["title", "html"],
            "additionalProperties": False,
        },
    },
]


def _inline_refs(node: Any, components: dict, seen: tuple = ()) -> Any:
    """Replace OpenAPI $refs with the referenced schema (no cycles in this API)."""
    if isinstance(node, dict):
        if "$ref" in node:
            name = node["$ref"].rsplit("/", 1)[-1]
            if name in seen:
                return {"type": "object"}
            return _inline_refs(components.get(name, {"type": "object"}), components, seen + (name,))
        return {k: _inline_refs(v, components, seen) for k, v in node.items() if k != "title"}
    if isinstance(node, list):
        return [_inline_refs(v, components, seen) for v in node]
    return node


def _tool_name(method: str, path: str) -> str:
    return (method.lower() + "_" + path.strip("/").replace("/", "_").replace("-", "_"))[:64]


@lru_cache(maxsize=1)
def api_tools() -> tuple[list[dict], dict[str, dict]]:
    """One tool per /api route of the planning service (the agent's own routes excluded)."""
    from api import server as srv

    spec = srv.app.openapi()
    components = spec.get("components", {}).get("schemas", {})
    tools, routes = [], {}
    for path, ops in sorted(spec.get("paths", {}).items()):
        if not path.startswith("/api/") or path.startswith("/api/agent"):
            continue
        for method, op in sorted(ops.items()):
            method = method.upper()
            title, desc = ROUTE_HELP.get((method, path), (op.get("summary") or path, op.get("description") or ""))
            schema: dict = {"type": "object", "properties": {}, "additionalProperties": False}
            body = op.get("requestBody", {}).get("content", {}).get("application/json", {}).get("schema")
            if body:
                body = _inline_refs(body, components)
                options = [s for s in body.get("anyOf", [body]) if s.get("type") != "null"]
                if options and options[0].get("type") == "object":
                    schema = {**options[0], "type": "object"}
            name = _tool_name(method, path)
            tools.append({
                "name": name,
                "description": f"{title}. {desc} (Calls {method} {path} on the planning service.)",
                "input_schema": schema,
            })
            routes[name] = {"method": method, "path": path, "title": title, "has_body": bool(body)}
    return tools, routes


def all_tools() -> list[dict]:
    tools = [*api_tools()[0], *APP_TOOLS]
    # streamed requests: tool inputs stream as they are generated; every input is validated before it runs
    return [{**t, "eager_input_streaming": True} for t in tools]


def tool_title(name: str) -> str:
    route = api_tools()[1].get(name)
    if route:
        return route["title"]
    return {"read_app_data": "Read app data", "show_in_app": "Open in the app", "render_visual": "Render visual"}.get(name, name)


@lru_cache(maxsize=1)
def _client_for_app():
    from fastapi.testclient import TestClient

    from api import server as srv

    return TestClient(srv.app, raise_server_exceptions=False)  # no `with`: the app's start-up already ran


def _data_dir():
    for d in (ROOT / "web" / "dist" / "data", ROOT / "web" / "public" / "data"):
        if d.is_dir():
            return d
    return ROOT / "web" / "public" / "data"


def _cut(text: str) -> str:
    if len(text) <= MAX_RESULT_CHARS:
        return text
    return text[:MAX_RESULT_CHARS] + f"\n[cut: {len(text) - MAX_RESULT_CHARS} more characters not shown; ask for something narrower]"


def run_tool(name: str, args: Any) -> tuple[bool, str, dict | None]:
    """Execute one tool call -> (ok, result text for the model, optional UI action)."""
    if not isinstance(args, dict):
        return False, json.dumps({"INVALID_JSON": json.dumps(args)}), None
    routes = api_tools()[1]
    if name in routes:
        r = routes[name]
        client = _client_for_app()
        res = client.request(r["method"], r["path"], json=args if r["has_body"] else None)
        text = res.text
        if res.status_code >= 400:
            return False, f"HTTP {res.status_code}: {text[:4000]}", None
        try:
            text = json.dumps(res.json(), separators=(",", ":"), ensure_ascii=False)
        except ValueError:
            pass
        return True, _cut(text), None
    if name == "read_app_data":
        f = args.get("file")
        if not isinstance(f, str) or not (f in DATA_FILES or re.fullmatch(r"days/\d{4}-\d{2}-\d{2}\.json", f)):
            return False, "file must be one of " + ", ".join(DATA_FILES) + " or days/YYYY-MM-DD.json", None
        p = _data_dir() / f
        if not p.is_file():
            return False, f"{f} does not exist (see meta.json for the stored days)", None
        return True, _cut(json.dumps(json.loads(p.read_text()), separators=(",", ":"), ensure_ascii=False)), None
    if name == "show_in_app":
        page, label, date = args.get("page"), args.get("label"), args.get("date")
        if page not in ("predict", "battery", "how_it_works") or not isinstance(label, str):
            return False, "page must be predict, battery or how_it_works, and label a short text", None
        if date is not None and not (page == "battery" and isinstance(date, str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}", date)):
            return False, "date is YYYY-MM-DD and only for page 'battery'", None
        return True, "The user now sees a button that opens it.", {"type": "action", "page": page, "date": date, "label": label[:60]}
    if name == "render_visual":
        title, markup = args.get("title"), args.get("html")
        if not isinstance(title, str) or not title.strip() or not isinstance(markup, str) or not markup.strip():
            return False, "title and html must be non-empty strings", None
        if len(markup) > 60_000:
            return False, "html is too large (max 60,000 characters); make the SVG/HTML more compact", None
        h = args.get("height")
        height = int(h) if isinstance(h, (int, float)) else 340
        height = max(140, min(760, height))
        return (
            True,
            "The interactive visual is now rendered in the chat above your reply.",
            {"type": "visual", "id": uuid.uuid4().hex[:12], "title": title.strip()[:100], "html": markup, "height": height},
        )
    return False, f"unknown tool {name}", None


# ---------------------------------------------------------------------------
# System prompt
# ---------------------------------------------------------------------------
@lru_cache(maxsize=1)
def how_it_works_text() -> str:
    for p in (ROOT / "web" / "dist" / "how_it_works.html", ROOT / "web" / "public" / "how_it_works.html"):
        if p.is_file():
            t = p.read_text(encoding="utf-8")
            t = re.sub(r"<(script|style)[\s\S]*?</\1>", "", t)
            t = re.sub(r"</(p|h\d|li|tr|div|section)>", "\n", t)
            t = re.sub(r"<[^>]+>", " ", t)
            t = html.unescape(t)
            return "\n".join(re.sub(r"[ \t]+", " ", line).strip() for line in t.splitlines() if line.strip())
    return "(not available)"


SYSTEM_PROMPT = """You are the assistant inside the Limmat Energie day-ahead planner, a web app for the trading desk of Limmat Energie AG, a (fictional) electricity distributor that must supply the city of Zurich. The data is real: Zurich's grid load (ewz) and Swiss day-ahead prices.

The people you talk to are often new to the energy industry. Explain in plain words, define a term the first time you use it, and keep answers short: a few sentences or a short list, then offer to go further. Use the app's real numbers, never made-up ones.

# What you can do
You have a tool for every function of the app's planning service, so you can do anything the app can do and show the results in words:
- Plan tomorrow (post_api_live_plan): tomorrow's demand and price forecast, the battery plan, the bids, cost and battery saving. You can run what-ifs: colder or warmer (temp_shift_c), more or less demand (demand_scale_pct), another gas price, a holiday, another battery.
- Check or download today's data (get_api_live_status, post_api_live_refresh). Downloading takes 1 to 3 minutes; say so before you start it.
- See past plans against what really happened (get_api_live_log).
- Replay a past day hour by hour with any battery (post_api_plan) and replay whole months (post_api_month, get_api_months) to judge a battery investment.
- See and start model updates (get_api_live_models, post_api_live_retrain). An update runs several minutes and loads the server; start it only when the user asks or agrees.
- Read the evaluation numbers and stored days (read_app_data).
- Give the user a button to the page where they can see it (show_in_app). Use it when a page shows what you explained better than words.
- Draw rich, interactive HTML/SVG charts and visual cards right inside the chat (render_visual). Whenever you show a trend, comparison, hourly/block profile, or when the user asks for a chart or graphic, call render_visual instead of writing ASCII/Unicode block charts (NEVER draw text bar charts with ███). Keep visuals crisp, light-themed (#ffffff background, #e3e6eb borders, #111827 text, tabular-nums, responsive width:100% SVGs with direct value labels and hover tooltips), self-contained with zero external links, and use the app's colour palette below.

The user only sees text you write after your last tool call: text written between tool calls is not shown. So run every tool you need first (including show_in_app), then write your whole answer in one final message.

Act when the user asks for something; for slow or heavy actions (download, model update) say what it does and how long it takes first, then do it if they asked for it. When a request is unclear, make a sensible choice, say which, and go on. If a tool fails, say what went wrong in plain words and what you can do instead.

# The app's pages
1. Predict tomorrow (page "predict"): the plan for tomorrow's delivery day. Top: bids are due at 11:00 Zurich time, the data status, the model status. Big numbers: energy to buy (MWh), expected cost (CHF), battery saving (CHF). Left: battery settings and "Adjust forecast" (temperature, demand, gas price, start level, holiday). Below: the demand or price chart (last 7 days actual, tomorrow's forecast with its likely range), the bids for the six 4-hour blocks (Store = charge the battery, Use battery = discharge it, Buy = just buy), hourly bids as CSV, and past results.
2. Battery investment (page "battery"): replays a new battery on every finished month (October 2025 to the latest month) and shows the extra saving per year, the investment (capacity x price per kWh), the break-even in years and the net gain over the battery's life. Below it, "Replay a past day" shows one day of September/October 2026: forecast against actual, and what the battery did hour by hour.
3. How it works (page "how_it_works"): the method, the models and the test results (full text below).

The app's colours: grey = actual values, teal = demand, violet = price, orange = battery (light = storing, dark = using), green / red = money saved / lost, blue = things you can click.

# Terms
- Day-ahead market: an auction that closes at 11:00 (Zurich time here) for each hour of the next day. The distributor must buy tomorrow's energy there before it knows exactly what the city will use.
- Block: the app forecasts and bids in six 4-hour blocks (00-04, 04-08, ... 20-24).
- MW is power (a rate); MWh is energy (power x hours). 20 MW for 2 hours = 40 MWh.
- Imbalance: buying too much or too little is settled afterwards at a penalty price (assumed 20 % worse than the day-ahead price; the evaluation also uses the real Swissgrid prices).
- Battery arbitrage: store energy when it is cheap, use it when it is expensive, so less is bought at the expensive hours. Round-trip efficiency: share of stored energy you get back (90 %). State of charge (SoC): how full the battery is.
- Standard battery: 20 MW / 40 MWh, kept between 10 % and 90 % full, at most one full cycle per day, wear cost 5 EUR/MWh, no selling back to the market.
- Prices are in EUR/MWh (the Swiss market trades in euros); costs and savings are shown in CHF.

# Facts about time
Each user message starts with a <context> block giving the current Zurich date and time and the page the user has open. "Tomorrow" is the delivery day of the live plan.

# How it works (the app's method page, full text)
"""


@lru_cache(maxsize=1)
def system_blocks() -> list[dict]:
    return [{"type": "text", "text": SYSTEM_PROMPT + how_it_works_text(), "cache_control": {"type": "ephemeral"}}]


# ---------------------------------------------------------------------------
# Sessions, rate limit, the loop
# ---------------------------------------------------------------------------
class _Session:
    def __init__(self) -> None:
        self.messages: list[dict] = []
        self.lock = threading.Lock()
        self.updated = time.time()


_sessions: dict[str, _Session] = {}
_sessions_lock = threading.Lock()
_recent: list[float] = []  # times of recent user messages (all users)


def _session(sid: str | None) -> tuple[str, _Session]:
    now = time.time()
    with _sessions_lock:
        for k in [k for k, s in _sessions.items() if now - s.updated > SESSION_TTL_S]:
            _sessions.pop(k, None)
        if sid and sid in _sessions:
            return sid, _sessions[sid]
        if len(_sessions) >= MAX_SESSIONS:
            oldest = min(_sessions, key=lambda k: _sessions[k].updated)
            _sessions.pop(oldest, None)
        sid = uuid.uuid4().hex
        _sessions[sid] = _Session()
        return sid, _sessions[sid]


def _allow_message() -> bool:
    now = time.time()
    with _sessions_lock:
        _recent[:] = [t for t in _recent if now - t < 3600]
        if len(_recent) >= MAX_MESSAGES_PER_HOUR:
            return False
        _recent.append(now)
        return True


def configured() -> bool:
    return bool(os.environ.get("ANTHROPIC_API_KEY") or os.environ.get("ANTHROPIC_AUTH_TOKEN"))


@lru_cache(maxsize=1)
def _anthropic():
    import anthropic

    return anthropic.Anthropic(max_retries=3, timeout=600.0)


def _context(page: str | None) -> str:
    now = dt.datetime.now(TZ)
    return f"<context>Now: {now:%A %d %B %Y, %H:%M} Zurich time. The user has the '{page or 'assistant'}' page open.</context>\n\n"


def _run_turn(session: _Session, user_text: str, page: str | None, emit) -> None:
    """One user message: call the model, run its tools, repeat until it answers. Emits UI events."""
    import anthropic

    client = _anthropic()
    start_len = len(session.messages)
    session.messages.append({"role": "user", "content": _context(page) + user_text})
    tools = all_tools()
    json_retries = 0
    steps = 0
    try:
        while True:
            steps += 1
            if steps > MAX_STEPS:
                emit({"type": "error", "message": "That took too many steps; I stopped. Try a narrower question."})
                break
            try:
                with client.beta.messages.stream(
                    model=MODEL,
                    max_tokens=MAX_TOKENS,
                    system=system_blocks(),
                    tools=tools,
                    messages=session.messages,
                    output_config={"effort": EFFORT},
                    cache_control={"type": "ephemeral"},
                    betas=["server-side-fallback-2026-07-01"],
                    fallbacks="default",
                ) as stream:
                    for event in stream:
                        if event.type == "text":
                            emit({"type": "text", "text": event.text})
                        elif event.type == "content_block_start" and event.content_block.type == "thinking":
                            emit({"type": "thinking"})
                    response = stream.get_final_message()
                json_retries = 0
            except ValueError:
                # tool-input JSON the SDK could not parse at all: no tool_use id to answer, so ask again
                json_retries += 1
                if json_retries > 2:
                    raise
                continue

            session.messages.append({"role": "assistant", "content": response.content})
            if response.stop_reason == "pause_turn":
                continue
            if response.stop_reason == "refusal":
                emit({"type": "error", "message": "I can't help with that one. Ask me about the app, the forecasts or the battery."})
                break
            tool_uses = [b for b in response.content if b.type == "tool_use"]
            if not tool_uses:
                break
            if response.stop_reason == "max_tokens":
                raise RuntimeError("the answer was cut off")

            results = []
            for block in tool_uses:
                shown_input = {"title": block.input.get("title")} if block.name == "render_visual" and isinstance(block.input, dict) else block.input
                emit({"type": "tool_start", "id": block.id, "name": block.name, "title": tool_title(block.name), "input": shown_input})
                try:
                    ok, text, ui_event = run_tool(block.name, block.input)
                except Exception as e:  # noqa: BLE001 - report any failure to the model as a tool error
                    ok, text, ui_event = False, f"{type(e).__name__}: {e}", None
                if ui_event:
                    emit(ui_event)
                emit({"type": "tool_end", "id": block.id, "ok": ok, "summary": text[:160] if not ok else ""})
                results.append({"type": "tool_result", "tool_use_id": block.id, "content": text, **({} if ok else {"is_error": True})})
            session.messages.append({"role": "user", "content": results})
    except anthropic.AuthenticationError:
        del session.messages[start_len:]
        emit({"type": "error", "message": "The assistant's API key is not valid. Ask the app's owner to set it."})
    except anthropic.RateLimitError:
        del session.messages[start_len:]
        emit({"type": "error", "message": "The assistant is busy right now (rate limit). Please try again in a minute."})
    except anthropic.APIStatusError as e:
        del session.messages[start_len:]
        emit({"type": "error", "message": f"The AI service returned an error ({e.status_code}). Please try again."})
    except anthropic.APIConnectionError:
        del session.messages[start_len:]
        emit({"type": "error", "message": "Could not reach the AI service. Please try again."})
    except Exception as e:  # noqa: BLE001 - keep the conversation usable whatever happened
        del session.messages[start_len:]
        emit({"type": "error", "message": f"Something went wrong ({type(e).__name__}). Please try again."})


class PastTurn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    role: Literal["user", "assistant"]
    text: str = Field(max_length=20000)


class ChatRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    session_id: str | None = Field(default=None, max_length=64)
    message: str = Field(min_length=1, max_length=4000)
    page: str | None = Field(default=None, max_length=40)
    # The chat so far, kept in the user's browser. Used only when this server no longer has the session
    # (restart or 6 h idle), so a chat reopened from the browser keeps its context.
    history: list[PastTurn] = Field(default_factory=list, max_length=40)


def _seed(history: list[PastTurn]) -> list[dict]:
    """Earlier questions and answers as plain messages: user first, roles alternating."""
    msgs: list[dict] = []
    for t in history:
        text = t.text.strip() or "(no answer)"
        if msgs and msgs[-1]["role"] == t.role:
            msgs[-1]["content"] += "\n\n" + text
        elif msgs or t.role == "user":
            msgs.append({"role": t.role, "content": text})
    if msgs and msgs[-1]["role"] == "user":  # the new message must follow an answer
        msgs.append({"role": "assistant", "content": "(no answer)"})
    return msgs


class ResetRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    session_id: str = Field(max_length=64)


@router.get("/api/agent/status")
def agent_status() -> dict:
    return {"configured": configured(), "model": MODEL}


@router.post("/api/agent/reset")
def agent_reset(req: ResetRequest) -> dict:
    with _sessions_lock:
        _sessions.pop(req.session_id, None)
    return {"ok": True}


@router.post("/api/agent/chat")
def agent_chat(req: ChatRequest):
    if not configured():
        return JSONResponse(status_code=503, content={"detail": "The assistant is not set up yet: the ANTHROPIC_API_KEY secret is missing."})
    if not _allow_message():
        return JSONResponse(status_code=429, content={"detail": "The assistant has had many questions this hour. Please try again later."})
    sid, session = _session(req.session_id)
    if not session.lock.acquire(blocking=False):
        return JSONResponse(status_code=409, content={"detail": "Still answering your last message."})
    session.updated = time.time()
    if not session.messages and req.history:
        session.messages = _seed(req.history)

    events: queue.Queue = queue.Queue()

    def worker() -> None:
        try:
            _run_turn(session, req.message, req.page, events.put)
        finally:
            session.updated = time.time()
            session.lock.release()
            events.put({"type": "done"})

    threading.Thread(target=worker, daemon=True).start()

    def stream():
        yield f"data: {json.dumps({'type': 'session', 'session_id': sid})}\n\n"
        while True:
            try:
                ev = events.get(timeout=10)
            except queue.Empty:
                yield ": keep-alive\n\n"  # slow tools (data download) must not let proxies close the stream
                continue
            yield f"data: {json.dumps(ev, ensure_ascii=False, default=str)}\n\n"
            if ev["type"] == "done":
                break

    return StreamingResponse(stream(), media_type="text/event-stream", headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})
