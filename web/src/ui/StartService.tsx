/** How to start the Python planning service. */
export function StartCommands() {
  return (
    <div className="commands">
      <span>Windows</span>
      <code>.venv\Scripts\python -m uvicorn api.server:app --port 8000</code>
      <span>macOS / Linux</span>
      <code>.venv/bin/python -m uvicorn api.server:app --port 8000</code>
    </div>
  );
}
