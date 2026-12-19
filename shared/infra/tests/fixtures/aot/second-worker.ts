import "./second-capture";
import { createApp } from "./app";

const app = createApp("second");

export default { fetch: (request: Request) => app.fetch(request) };
