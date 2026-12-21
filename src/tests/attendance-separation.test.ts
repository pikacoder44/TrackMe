import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const read = (p: string) => fs.readFileSync(path.join(__dirname, "../..", p), "utf8");
const ATTENDANCE_ENDPOINT = /sessions\/(clock-in|clock-out|break)/;

describe("monitoring never controls attendance", () => {
  it("the extension's background worker and sync engine never call an attendance command", () => {
    // Lost connection, sync failures and worker restarts therefore cannot clock anyone out.
    expect(read("extension/background.js")).not.toMatch(ATTENDANCE_ENDPOINT);
    expect(read("extension/sync-engine.js")).not.toMatch(ATTENDANCE_ENDPOINT);
  });

  it("the popup has no control wired to an attendance command", () => {
    const popup = read("extension/popup.js");
    expect(popup).not.toMatch(/addEventListener\(\s*"click",\s*handle(ClockIn|ClockOut|StartBreak|EndBreak)/);
    expect(popup).not.toMatch(/btn(ClockIn|ClockOut\w*|StartBreak|EndBreak)\.addEventListener/);
  });

  it("activity upload only reads work sessions, to check ownership", () => {
    const route = read("src/app/api/v1/events/sync/route.ts");
    const chunk = route.slice(route.indexOf('.from("work_sessions")'), route.indexOf('.from("work_sessions")') + 250);
    expect(chunk).toMatch(/\.select\(/);
    expect(route).not.toMatch(/work_sessions"\)\s*\.(insert|update|upsert|delete)/);
  });

  it("attendance state is only changed by the shared service's database functions", () => {
    for (const file of [
      "src/app/api/v1/sessions/clock-in/route.ts",
      "src/app/api/v1/sessions/clock-out/route.ts",
      "src/app/api/v1/sessions/break/route.ts",
      "src/app/api/v1/sessions/current/route.ts",
      "src/app/dashboard/actions.ts",
      "src/app/manager/members/actions.ts",
    ]) {
      const src = read(file);
      expect(src, file).not.toMatch(/from\("work_sessions"\)\s*\.(insert|update|upsert|delete)/);
      expect(src, file).not.toMatch(/from\("time_entries"\)\s*\.(update|upsert|delete)/);
    }
  });
});
