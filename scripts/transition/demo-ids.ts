// The demo work records the transition marks, from the application's own list of demo ids.
import { demoIds } from "../../src/lib/reporting/demo-ids";

export function demoRecordIds() {
  const { entries, breaks } = demoIds();
  return { entries, breaks };
}
