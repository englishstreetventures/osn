import { Database } from "bun:sqlite";

import { localDbUrl } from "../drizzle.config";
import { TRIGGERS } from "./triggers";

const db = new Database(localDbUrl, { create: false, readwrite: true });
try {
  db.transaction(() => {
    for (const statement of TRIGGERS) db.run(statement);
  })();
} finally {
  db.close();
}
