import { Elysia, t } from "elysia";

export const createApp = (prefix: string) =>
  new Elysia().post(
    `/${prefix}`,
    { body: t.Object({ name: t.String() }) },
    ({ body }) => body.name,
  );
