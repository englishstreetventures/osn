import { DateTimeFormat, Temporal } from "@shared/temporal";

export default {
  fetch(): Response {
    return Response.json({
      now: Temporal.Now.instant().toString(),
      formatted: new DateTimeFormat("en-GB", { dateStyle: "long" }).format(
        Temporal.PlainDate.from("2026-12-17"),
      ),
    });
  },
};
