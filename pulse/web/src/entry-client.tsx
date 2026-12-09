import { mount, StartClient } from "@solidjs/start/client";

if (import.meta.hot) import.meta.hot.accept(() => import.meta.hot?.invalidate());

mount(() => <StartClient />, document.getElementById("root") as HTMLElement);
