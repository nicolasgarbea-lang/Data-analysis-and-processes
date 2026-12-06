import { memo, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { ArrowUpIcon, ArrowUpRightIcon, BarChart3Icon, CheckIcon, ExternalLinkIcon, Maximize2Icon, Minimize2Icon, PlusIcon, TriangleAlertIcon, XIcon } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { activeChat, ask, deleteChat, getAgentStatus, newConversation, openChat, useAgent, type AppAction, type AppVisual, type Chat, type Part, type ToolStep } from "../data/agent";
import { prefetchInvestData, prefetchPredictData, useApiHealth } from "../data/api";
import { fmtLongDate } from "../lib/format";
import { Loading, Offline, PageHead } from "../ui/Kit";

const REMARK_PLUGINS = [remarkGfm];

/** Questions a newcomer to the energy market might start with. */
const SUGGESTIONS = [
  "What does this app do, in simple words?",
  "What should we bid for tomorrow, and why?",
  "What happens to tomorrow's plan if it is 5 °C colder?",
  "Would a 40 MW / 80 MWh battery pay for itself?",
  "What did the battery do on 15 October 2026?",
];

const CAN_DO = ["Plan tomorrow and try what-ifs", "Replay past days and months", "Compare batteries and costs", "Check data and model updates", "Explain every number and term"];

export function Assistant() {
  const health = useApiHealth();
  const status = useQuery({ queryKey: ["agent-status"], queryFn: getAgentStatus, enabled: !!health.data, retry: false, staleTime: 60000 });
  const agent = useAgent();
  const ready = !!status.data?.configured;

  if (health.isLoading) return <Loading>Connecting to the planning service…</Loading>;
  if (!health.data) return <Offline />;

  return (
    <>
      <PageHead
        band
        sheet
        title="Assistant"
        subtitle={
          <>
            <span>Uses every tool in the app</span>
            <span>Answers in plain words</span>
          </>
        }
        stats={
          <p className="max-w-2xl text-[17px] leading-relaxed text-white/75">
            Ask anything about tomorrow's electricity plan, the battery or the market. The assistant runs the app's forecasts, plans and replays for you and <span className="font-semibold text-white">explains what the numbers mean</span>.
          </p>
        }
      >
        <Button variant="outline" onClick={newConversation} disabled={agent.busy || !agent.activeId}>
          <PlusIcon data-icon="inline-start" />
          New chat
        </Button>
      </PageHead>

      <div className="layout">
        <Card className="settings min-w-0 gap-3.5 rounded-xl border-transparent bg-(--panel) pt-4 pb-5 [--card-spacing:--spacing(5)]">
          {agent.chats.length > 0 && (
            <>
              <CardHeader>
                <CardTitle>Recent chats</CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-[minmax(0,1fr)] gap-1">
                {agent.chats.map((c) => (
                  <ChatRow key={c.id} chat={c} active={c.id === agent.activeId} busy={agent.busy} />
                ))}
                <p className="pt-1 text-[11.5px] text-muted-foreground">Your last 5 chats are kept in this browser only.</p>
              </CardContent>
              <div className="px-5 pt-1.5">
                <Separator className="bg-(--rule-soft)" />
              </div>
            </>
          )}
          <CardHeader>
            <CardTitle>Try asking</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-1.5">
            {SUGGESTIONS.map((q) => (
              <button
                key={q}
                type="button"
                disabled={!ready || agent.busy}
                onClick={() => ask(q)}
                className="rounded-md border border-transparent bg-card px-3 py-2 text-left text-[13px] leading-snug text-foreground shadow-xs transition-colors hover:border-primary/30 hover:text-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50"
              >
                {q}
              </button>
            ))}
          </CardContent>
          <div className="px-5 pt-1.5">
            <Separator className="bg-(--rule-soft)" />
          </div>
          <CardHeader>
            <CardTitle>What it can do</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="grid gap-1.5 text-[13px] text-muted-foreground">
              {CAN_DO.map((c) => (
                <li key={c} className="flex items-start gap-2">
                  <CheckIcon className="mt-0.5 size-3.5 shrink-0 text-primary" />
                  {c}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>

        <div className="min-w-0">
          {status.isError && (
            <Alert>
              <TriangleAlertIcon />
              <AlertDescription>The assistant service did not answer. Reload the page to try again.</AlertDescription>
            </Alert>
          )}
          {status.data && !ready && (
            <Alert className="border-amber-200 bg-amber-50 text-amber-900">
              <TriangleAlertIcon />
              <AlertDescription className="text-amber-900">The assistant is not switched on yet: the service needs an Anthropic API key (the ANTHROPIC_API_KEY secret).</AlertDescription>
            </Alert>
          )}
          <Conversation />
          <Composer disabled={!ready} busy={agent.busy} />
        </div>
      </div>
    </>
  );
}

/** One saved chat in the side panel: opens it; the cross deletes it. */
const ChatRow = memo(function ChatRow({ chat, active, busy }: { chat: Chat; active: boolean; busy: boolean }) {
  return (
    <div className={cn("group/chat flex min-w-0 items-center rounded-md transition-colors", active ? "bg-card shadow-xs" : "hover:bg-card/70")}>
      <button
        type="button"
        onClick={() => openChat(chat.id)}
        disabled={busy && !active}
        aria-current={active ? "true" : undefined}
        className="min-w-0 flex-1 rounded-md px-3 py-2 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50"
      >
        <span className={cn("block truncate text-[13px]", active ? "font-medium text-foreground" : "text-foreground/85")}>{chat.title}</span>
        <span className="block text-[11.5px] text-muted-foreground">{ago(chat.updatedAt)}</span>
      </button>
      <button
        type="button"
        onClick={() => deleteChat(chat.id)}
        disabled={busy && active}
        aria-label={`Delete chat: ${chat.title}`}
        className="mr-1 inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground opacity-0 transition-opacity group-hover/chat:opacity-100 hover:bg-muted hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:hidden"
      >
        <XIcon className="size-3.5" />
      </button>
    </div>
  );
});

/** "just now", "12 min ago", "3 h ago", "yesterday", "4 Dec". */
function ago(t: number) {
  const s = (Date.now() - t) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 2 * 86400) return "yesterday";
  return new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

function Conversation() {
  const turns = activeChat(useAgent())?.turns ?? [];
  const end = useRef<HTMLDivElement>(null);
  const count = turns.length;
  useEffect(() => {
    if (count) end.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [count]);
  if (!turns.length) return null;
  return (
    <div className="grid gap-6 pb-2">
      {turns.map((t, i) =>
        t.role === "user" ? (
          <div key={i} className="flex justify-end">
            <p className="max-w-[80%] rounded-2xl rounded-br-md bg-(--masthead) px-4 py-2.5 text-[14px] leading-relaxed whitespace-pre-wrap text-white">{t.text}</p>
          </div>
        ) : (
          <div key={i} className="relative min-w-0 border-t pt-4 before:absolute before:-top-px before:left-0 before:h-0.5 before:w-10 before:bg-(--masthead)">
            <div className="grid gap-3">
              {t.parts.map((p, j) => (
                <ReplyPart key={j} part={p} />
              ))}
              {!t.done && (t.thinking || t.parts.length === 0 || t.parts[t.parts.length - 1].kind !== "text") && (
                <p className="flex items-center gap-2 text-[13px] text-muted-foreground">
                  <Spinner />
                  Thinking…
                </p>
              )}
            </div>
          </div>
        ),
      )}
      <div ref={end} />
    </div>
  );
}

const ReplyPart = memo(function ReplyPart({ part }: { part: Part }) {
  if (part.kind === "text")
    return (
      <div className="md">
        <Markdown remarkPlugins={REMARK_PLUGINS}>{part.text}</Markdown>
      </div>
    );
  if (part.kind === "tool") return <ToolLine step={part.step} />;
  if (part.kind === "action") return <ActionButton action={part.action} />;
  if (part.kind === "visual") return <VisualCard visual={part.visual} />;
  return (
    <Alert variant="destructive">
      <TriangleAlertIcon />
      <AlertDescription>{part.message}</AlertDescription>
    </Alert>
  );
});

/** One tool call, shown as a quiet line: what it did and whether it worked. */
function ToolLine({ step }: { step: ToolStep }) {
  const args = step.input && typeof step.input === "object" && Object.keys(step.input as object).length ? JSON.stringify(step.input) : "";
  return (
    <div className="flex min-w-0 items-center gap-2 text-[12.5px] text-muted-foreground">
      <span className="inline-flex size-4 shrink-0 items-center justify-center">
        {step.state === "running" ? <Spinner className="size-3.5" /> : step.state === "ok" ? <CheckIcon className="size-3.5 text-foreground/60" /> : <TriangleAlertIcon className="size-3.5 text-amber-600" />}
      </span>
      <span className="shrink-0 font-medium text-foreground/80">{step.title}</span>
      {args && <span className="truncate font-mono text-[11.5px] text-muted-foreground/80">{args}</span>}
      {step.state === "error" && (
        <span className="shrink-0 text-amber-700" title={step.summary}>
          didn't work, adjusting
        </span>
      )}
    </div>
  );
}

/** Wraps an HTML/SVG snippet in a self-contained light document with app tokens and auto-height messaging. */
function buildVisualDoc(id: string, raw: string): string {
  const baseCss = `<style>
*,*::before,*::after{box-sizing:border-box}
:root{--demand:#0d9488;--demand-tint:#dff5f2;--price:#7c4dcc;--price-tint:#eee7f9;--charge:#f59e5b;--charge-tint:#fff3e8;--use:#c2410c;--use-tint:#fde6d8;--saving:#15803d;--penalty:#c62828;--masthead:#12263a;--border:#e3e6eb;--ink:#111827;--ink-2:#4b5563;--muted:#6b7280}
html,body{margin:0;padding:0;background:#fff;color:var(--ink);font-family:"Segoe UI",-apple-system,BlinkMacSystemFont,"Helvetica Neue",Roboto,Arial,sans-serif;font-size:13.5px;line-height:1.45;-webkit-font-smoothing:antialiased;font-variant-numeric:tabular-nums;overflow-x:hidden}
body{padding:16px}
svg{max-width:100%;height:auto;display:block}
</style>`;
  const resizeScript = `<script>
(function(){
  var id=${JSON.stringify(id)};
  function report(){
    var h=Math.ceil(Math.max(document.body?document.body.scrollHeight:0,document.documentElement?document.documentElement.scrollHeight:0));
    if(h>0)parent.postMessage({type:"limmat-visual-height",id:id,height:h},"*");
  }
  if(typeof ResizeObserver!=="undefined"){
    var ro=new ResizeObserver(report);
    ro.observe(document.documentElement);
    if(document.body)ro.observe(document.body);
  }
  window.addEventListener("load",report);
  setTimeout(report,60);
  setTimeout(report,250);
})();
</script>`;
  if (/<html[\s>]/i.test(raw) || /<!doctype/i.test(raw)) {
    const withCss = /<\/head>/i.test(raw) ? raw.replace(/<\/head>/i, `${baseCss}</head>`) : `${baseCss}${raw}`;
    return /<\/body>/i.test(withCss) ? withCss.replace(/<\/body>/i, `${resizeScript}</body>`) : `${withCss}${resizeScript}`;
  }
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${baseCss}</head><body>${raw}${resizeScript}</body></html>`;
}

/** In-browser sandboxed HTML/SVG visual renderer, auto-sized to its content. */
const VisualCard = memo(function VisualCard({ visual }: { visual: AppVisual }) {
  const [height, setHeight] = useState(visual.height ?? 340);
  const [collapsed, setCollapsed] = useState(false);
  const doc = useMemo(() => buildVisualDoc(visual.id, visual.html), [visual.id, visual.html]);

  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      const d = e.data;
      if (d && d.type === "limmat-visual-height" && d.id === visual.id && typeof d.height === "number") {
        const clamped = Math.max(120, Math.min(860, Math.ceil(d.height)));
        setHeight((prev) => (Math.abs(prev - clamped) > 2 ? clamped : prev));
      }
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, [visual.id]);

  const openInTab = () => {
    const url = URL.createObjectURL(new Blob([doc], { type: "text/html" }));
    window.open(url, "_blank", "noopener,noreferrer");
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card shadow-xs">
      <div className="flex items-center justify-between gap-2 border-b border-border bg-muted/40 px-3.5 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <BarChart3Icon className="size-3.5 shrink-0 text-primary" />
          <span className="truncate text-[13px] font-medium text-foreground">{visual.title}</span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={openInTab}
            title="Open visual in new tab"
            className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <ExternalLinkIcon className="size-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            title={collapsed ? "Expand visual" : "Collapse visual"}
            className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            {collapsed ? <Maximize2Icon className="size-3.5" /> : <Minimize2Icon className="size-3.5" />}
          </button>
        </div>
      </div>
      {!collapsed && (
        <iframe
          srcDoc={doc}
          title={visual.title}
          sandbox="allow-scripts"
          style={{ height }}
          className="block w-full border-0 bg-white"
        />
      )}
    </div>
  );
});

function ActionButton({ action }: { action: AppAction }) {
  const qc = useQueryClient();
  const prefetch = () => {
    if (action.page === "battery") prefetchInvestData(qc, action.date ?? undefined);
    else if (action.page === "predict") prefetchPredictData(qc);
  };
  const label = (
    <>
      {action.label}
      <ArrowUpRightIcon data-icon="inline-end" />
    </>
  );
  if (action.page === "how_it_works")
    return (
      <Button variant="outline" size="sm" className="w-fit" asChild>
        <a href={`${import.meta.env.BASE_URL}how_it_works.html`} target="_blank" rel="noreferrer">
          {label}
        </a>
      </Button>
    );
  return (
    <Button variant="outline" size="sm" className="w-fit" asChild title={action.date ? `Opens ${fmtLongDate(action.date)}` : undefined}>
      {action.page === "battery" ? (
        <Link to="/battery" search={action.date ? { date: action.date } : {}} onMouseEnter={prefetch} onFocus={prefetch}>
          {label}
        </Link>
      ) : (
        <Link to="/" onMouseEnter={prefetch} onFocus={prefetch}>
          {label}
        </Link>
      )}
    </Button>
  );
}

/** The message box. It sticks to the bottom of the window while the conversation scrolls with the page. */
function Composer({ disabled, busy }: { disabled: boolean; busy: boolean }) {
  const [text, setText] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);
  const send = () => {
    if (!text.trim() || busy || disabled) return;
    ask(text.trim());
    setText("");
  };
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 320)}px`;
    el.style.overflowY = el.scrollHeight > 320 ? "auto" : "hidden"; // only a very long message scrolls inside the box
  }, [text]);
  return (
    <div className="sticky bottom-0 z-10 -mx-1 bg-background px-1 pt-3 pb-4">
      <div className={cn("flex items-end gap-2 rounded-xl border border-input bg-card p-2 shadow-[0_8px_24px_-12px_rgba(18,38,58,0.25)] focus-within:border-primary/50 focus-within:ring-2 focus-within:ring-ring/20", disabled && "opacity-60")}>
        <textarea
          ref={box}
          rows={1}
          value={text}
          disabled={disabled}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send();
            }
          }}
          placeholder={disabled ? "The assistant is not switched on yet" : "Ask anything…"}
          aria-label="Message to the assistant"
          className="max-h-[320px] min-h-9 flex-1 resize-none overflow-y-hidden bg-transparent px-2 py-1.5 text-[14px] leading-relaxed outline-none placeholder:text-muted-foreground"
        />
        <Button size="icon" onClick={send} disabled={disabled || busy || !text.trim()} aria-label="Send">
          {busy ? <Spinner /> : <ArrowUpIcon />}
        </Button>
      </div>
      <p className="mt-1.5 px-1 text-[11.5px] text-muted-foreground">Enter to send, Shift + Enter for a new line. The assistant can make mistakes; the numbers come from the app's own tools.</p>
    </div>
  );
}
