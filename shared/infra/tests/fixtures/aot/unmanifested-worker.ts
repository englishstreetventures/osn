import "./unmanifested-capture";
import { createApp } from "./app";

const app = createApp("unmanifested");

export default { fetch: (request: Request) => app.fetch(request) };
