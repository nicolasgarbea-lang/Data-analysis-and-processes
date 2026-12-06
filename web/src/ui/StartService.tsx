/** How to start the Python planning service. */
export function StartCommands() {
  const cmd = "block overflow-x-auto rounded-md border bg-muted px-3 py-2 font-mono text-xs whitespace-nowrap";
  return (
    <div className="grid gap-1.5 text-sm">
      <span className="text-muted-foreground">Windows</span>
      <code className={cmd}>.venv\Scripts\python -m uvicorn api.server:app --port 8000</code>
      <span className="mt-1.5 text-muted-foreground">macOS / Linux</span>
      <code className={cmd}>.venv/bin/python -m uvicorn api.server:app --port 8000</code>
    </div>
  );
}
