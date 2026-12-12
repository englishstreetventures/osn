import { render } from "@solidjs/web";

import App from "./App";
import { captureDisownToken } from "./lib/disown";
import { captureEmailLinkSecret } from "./lib/email-link";
import { initTheme } from "./lib/theme";

if (import.meta.hot) import.meta.hot.accept(() => import.meta.hot?.invalidate());

captureEmailLinkSecret();
captureDisownToken();
initTheme();

render(() => <App />, document.getElementById("root") as HTMLElement);
