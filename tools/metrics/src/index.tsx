import { render } from "@solidjs/web";

import { Dashboard } from "./Dashboard.tsx";

import "./metrics.css";

if (import.meta.hot) import.meta.hot.accept(() => import.meta.hot?.invalidate());

const root = document.getElementById("root");
if (!root) throw new Error("#root missing from index.html");

render(() => <Dashboard />, root);
