import "./clean-capture.ts";
import { createApp } from "./app";

const app = createApp("unguarded");

export default { fetch: (request: Request) => app.fetch(request) };
