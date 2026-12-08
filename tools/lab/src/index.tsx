import { render } from "solid-js/web";

import { Lab } from "./Lab.tsx";

import "./lab.css";

if (import.meta.hot) import.meta.hot.accept(() => import.meta.hot?.invalidate());

const root = document.getElementById("root");
if (!root) throw new Error("#root missing from index.html");

render(() => <Lab />, root);
