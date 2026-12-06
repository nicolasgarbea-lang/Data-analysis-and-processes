import { lazy, StrictMode, Suspense, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import {
  createHashHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import "./styles.css";
import { attachCacheCleaner, prefetchInvestData, prefetchPredictData, useMeta } from "./data/api";
import { getAgentStatus } from "./data/agent";
import { ExternalLinkIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  NavigationMenu,
  NavigationMenuItem,
  NavigationMenuLink,
  NavigationMenuList,
} from "@/components/ui/navigation-menu";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Loading } from "./ui/Kit";

const loadPredict = () => import("./routes/Predict").then((m) => ({ default: m.Predict }));
const loadInvest = () => import("./routes/Invest").then((m) => ({ default: m.Invest }));
const loadAssistant = () => import("./routes/Assistant").then((m) => ({ default: m.Assistant }));

const Predict = lazy(loadPredict);
const Invest = lazy(loadInvest);
const Assistant = lazy(loadAssistant);

type DaySearch = { date?: string };
const daySearch = (s: Record<string, unknown>): DaySearch =>
  typeof s.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s.date)
    ? { date: s.date }
    : {};

/** A top-bar section link: prefetches both the route bundle and its data on hover/focus. */
function NavLink({
  to,
  children,
}: {
  to: "/" | "/battery" | "/assistant";
  children: ReactNode;
}) {
  const qc = useQueryClient();
  const prefetch = () => {
    if (to === "/") {
      void loadPredict();
      prefetchPredictData(qc);
    } else if (to === "/battery") {
      void loadInvest();
      prefetchInvestData(qc);
    } else {
      void loadAssistant();
      if (qc.getQueryData(["api-health"]) === true) {
        qc.prefetchQuery({ queryKey: ["agent-status"], queryFn: getAgentStatus, staleTime: 60000 });
      }
    }
  };
  return (
    <NavigationMenuItem className="h-full">
      <NavigationMenuLink
        asChild
        className="-mb-px flex h-full flex-row items-center rounded-none border-b-2 border-transparent px-3 font-medium whitespace-nowrap text-white/65 hover:bg-transparent hover:text-white focus:bg-transparent focus:text-white data-[status=active]:border-[#7fb0ff] data-[status=active]:font-semibold data-[status=active]:text-white"
      >
        <Link
          to={to}
          onMouseEnter={prefetch}
          onFocus={prefetch}
          activeOptions={{ exact: to === "/", includeSearch: false }}
          activeProps={{ "aria-current": "page" }}
        >
          {children}
        </Link>
      </NavigationMenuLink>
    </NavigationMenuItem>
  );
}

function Shell() {
  const meta = useMeta();
  return (
    <TooltipProvider>
      {/* overflow-x-clip: the navy bands paint full viewport width, which must never widen the page */}
      <div className="overflow-x-clip">
        <header className="sticky top-0 z-20 flex h-14 flex-wrap items-stretch gap-x-8 bg-(--masthead) px-4 text-white will-change-transform max-[720px]:h-auto sm:px-6">
          <Link
            to="/"
            className="flex h-14 items-center gap-2.5 text-[15px] font-semibold whitespace-nowrap"
          >
            <span
              className="inline-flex size-[26px] items-end gap-0.5 rounded-md bg-white/10 p-[5px]"
              aria-hidden="true"
            >
              <i className="h-[55%] flex-1 rounded-[1px] bg-[#7fb0ff]" />
              <i className="h-full flex-1 rounded-[1px] bg-white" />
              <i className="h-[40%] flex-1 rounded-[1px] bg-[#f5b041]" />
            </span>
            {meta.data?.company ?? "Limmat Energie AG"}
          </Link>
          <NavigationMenu
            aria-label="Sections"
            viewport={false}
            className="max-w-none flex-none items-stretch max-[720px]:order-3 max-[720px]:w-full max-[720px]:justify-start [&>div]:h-full"
          >
            <NavigationMenuList className="h-full gap-1 max-[720px]:-ml-3 max-[720px]:h-11">
              <NavLink to="/">Predict tomorrow</NavLink>
              <NavLink to="/battery">Battery investment</NavLink>
              <NavLink to="/assistant">Assistant</NavLink>
            </NavigationMenuList>
          </NavigationMenu>
          <div className="ml-auto flex items-center">
            <Button
              variant="outline"
              size="xs"
              className="border-white/25 bg-transparent text-white shadow-none hover:border-white/40 hover:bg-white/10 hover:text-white"
              asChild
            >
              <a
                href={`${import.meta.env.BASE_URL}how_it_works.html`}
                target="_blank"
                rel="noreferrer"
              >
                How it works
                <ExternalLinkIcon data-icon="inline-end" />
              </a>
            </Button>
          </div>
        </header>
        <main className="mx-auto max-w-[1360px] px-4 pt-6 pb-14 sm:px-6">
          <Suspense fallback={<Loading />}>
            <Outlet />
          </Suspense>
        </main>
      </div>
    </TooltipProvider>
  );
}

const rootRoute = createRootRoute({ component: Shell });
const predictRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: Predict,
});
const investRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/battery",
  component: Invest,
  validateSearch: daySearch,
});

const assistantRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/assistant",
  component: Assistant,
});

const router = createRouter({
  routeTree: rootRoute.addChildren([predictRoute, investRoute, assistantRoute]),
  history: createHashHistory(), // works from any static file host
  scrollRestoration: true,
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

const queryClient = new QueryClient({
  defaultOptions: { queries: { refetchOnWindowFocus: false, gcTime: 10 * 60_000 } },
});
attachCacheCleaner(queryClient);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
