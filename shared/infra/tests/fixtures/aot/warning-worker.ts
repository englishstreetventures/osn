import "./warning-capture";
import { createApp } from "./app";

const app = createApp("warning");

export default { fetch: (request: Request) => app.fetch(request) };
