import { AuthProvider } from "@shared/rp-auth/solid";
import { Toaster } from "@shared/toast";
import { createRouter, intentPreload, type RouteSectionProps, useLocation } from "@solidjs/router";
import { type Component, lazy, Loading, Show } from "solid-js";

import { AuthErrorToast } from "./components/AuthErrorToast";
import { Header } from "./components/Header";
import { OnboardingGate } from "./components/OnboardingGate";
import { authConfig } from "./lib/auth";

import "./app.css";

function Layout(props: RouteSectionProps) {
  const location = useLocation();
  const isHome = () => location.pathname === "/";
  const isWelcome = () => location.pathname === "/welcome";

  return (
    <>
      <AuthErrorToast />
      <OnboardingGate />
      <Show when={!isHome() && !isWelcome()}>
        <Header />
      </Show>
      {props.children}
      <Toaster position="bottom-right" />
    </>
  );
}

function routePage(load: () => Promise<{ default: Component }>) {
  const Page = lazy(load);
  return Object.assign(
    () => (
      <Loading>
        <Page />
      </Loading>
    ),
    { preload: Page.preload },
  );
}

const Router = createRouter({
  routes: [
    { path: "/", component: routePage(() => import("./routes/index")) },
    { path: "/calendar", component: routePage(() => import("./routes/calendar")) },
    { path: "/close-friends", component: routePage(() => import("./routes/close-friends")) },
    { path: "/events/:id", component: routePage(() => import("./routes/events/[id]")) },
    { path: "/privacy", component: routePage(() => import("./routes/privacy")) },
    { path: "/series/:id", component: routePage(() => import("./routes/series/[id]")) },
    { path: "/settings", component: routePage(() => import("./routes/settings")) },
    { path: "/terms", component: routePage(() => import("./routes/terms")) },
    {
      path: "/venues/:orgHandle/:venueHandle",
      component: routePage(() => import("./routes/venues/[orgHandle]/[venueHandle]")),
    },
    { path: "/welcome", component: routePage(() => import("./routes/welcome")) },
  ],
  preloadLinks: intentPreload(),
});

export default function App() {
  return (
    <AuthProvider config={authConfig}>
      <Router>{Layout}</Router>
    </AuthProvider>
  );
}
