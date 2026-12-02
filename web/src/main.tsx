import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createHashHistory, createRootRoute, createRoute, createRouter, Link, Outlet, RouterProvider } from "@tanstack/react-router";
import "./styles.css";
import { useMeta } from "./data/api";
import { Icon } from "./ui/Kit";
import { Predict } from "./routes/Predict";
import { Invest } from "./routes/Invest";

type DaySearch = { date?: string };
const daySearch = (s: Record<string, unknown>): DaySearch => (typeof s.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s.date) ? { date: s.date } : {});

function Shell() {
  const meta = useMeta();
  return (
    <>
      <header className="topbar">
        <Link to="/" className="brand">
          <span className="brand-mark" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
          {meta.data?.company ?? "Limmat Energie AG"}
        </Link>
        <nav className="tabs" aria-label="Sections">
          <Link to="/" activeOptions={{ exact: true, includeSearch: false }} activeProps={{ "aria-current": "page" }}>
            Predict tomorrow
          </Link>
          <Link to="/battery" activeOptions={{ includeSearch: false }} activeProps={{ "aria-current": "page" }}>
            Battery investment
          </Link>
        </nav>
        <div className="topbar-end">
          <a className="btn xs" href={`${import.meta.env.BASE_URL}how_it_works.html`} target="_blank" rel="noreferrer">
            How it works
            <Icon name="external" />
          </a>
        </div>
      </header>
      <main className="page">
        <Outlet />
      </main>
    </>
  );
}

const rootRoute = createRootRoute({ component: Shell });
const predictRoute = createRoute({ getParentRoute: () => rootRoute, path: "/", component: Predict });
const investRoute = createRoute({ getParentRoute: () => rootRoute, path: "/battery", component: Invest, validateSearch: daySearch });

const router = createRouter({
  routeTree: rootRoute.addChildren([predictRoute, investRoute]),
  history: createHashHistory(), // works from any static file host
  scrollRestoration: true,
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

const queryClient = new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false } } });

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
