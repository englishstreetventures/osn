import "./clean-capture";
import { createApp } from "./app";

const app = createApp("clean");

export default { fetch: (request: Request) => app.fetch(request) };
