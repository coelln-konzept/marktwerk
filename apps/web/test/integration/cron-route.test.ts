import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { JOBS } from "@marktwerk/jobs";
import { describe, expect, it, vi } from "vitest";
import { handleCronRequest } from "@/server/cron";
import { db } from "@/server/db";

/** The handler behind POST /api/cron/[job] (route.ts only passes env.CRON_SECRET, JOBS and db). */
const SECRET = "cron-test-secret-that-is-at-least-32-characters";
const post = (authorization?: string) =>
  new Request("http://localhost:3000/api/cron/x", {
    method: "POST",
    headers: authorization ? { authorization } : {},
  });

function setup(run: () => Promise<unknown>) {
  const job = vi.fn(run);
  const logError = vi.fn<(line: string) => void>();
  const deps = { secret: SECRET, jobs: { "test-job": { run: job } }, db, logError };
  return { job, logError, deps };
}

describe("cron route handler", () => {
  it("checks the secret before anything else", async () => {
    const { job, deps } = setup(async () => ({ done: 1 }));
    for (const auth of [undefined, "Bearer wrong", `Bearer ${SECRET}x`]) {
      expect((await handleCronRequest(post(auth), "test-job", deps)).status).toBe(401);
    }
    // No secret configured: nothing is accepted, not even an empty bearer.
    const open = await handleCronRequest(post("Bearer "), "test-job", {
      ...deps,
      secret: undefined,
    });
    expect(open.status).toBe(401);
    expect(job).not.toHaveBeenCalled();
  });

  it("answers 404 for an unknown job", async () => {
    const { deps } = setup(async () => null);
    const res = await handleCronRequest(post(`Bearer ${SECRET}`), "toString", deps);
    expect(res.status).toBe(404);
  });

  it("runs the job and returns its result", async () => {
    const { job, logError, deps } = setup(async () => ({ sent: 2 }));
    const res = await handleCronRequest(post(`Bearer ${SECRET}`), "test-job", deps);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ job: "test-job", result: { sent: 2 } });
    expect(job).toHaveBeenCalledWith(db);
    expect(logError).not.toHaveBeenCalled();
  });

  it("logs one structured line and answers 500 when the job throws", async () => {
    const { logError, deps } = setup(async () => {
      throw new Error(
        `connect failed for postgres://marktwerk_app:hunter2@db.example:6543/app\nwith ${SECRET}`,
      );
    });
    const res = await handleCronRequest(post(`Bearer ${SECRET}`), "test-job", deps);

    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body).toEqual({ job: "test-job", error: "Job failed, see the server log" });

    expect(logError).toHaveBeenCalledTimes(1);
    const line = logError.mock.calls[0]?.[0] ?? "";
    expect(line).not.toContain("\n");
    expect(line).not.toContain("hunter2");
    expect(line).not.toContain(SECRET);
    expect(JSON.parse(line)).toEqual({
      level: "error",
      msg: "cron job failed",
      job: "test-job",
      error: "Error: connect failed for postgres://***@db.example:6543/app with ***",
      durationMs: expect.any(Number),
    });
  });

  it("logs non-Error throws too", async () => {
    const { logError, deps } = setup(() => Promise.reject("plain string"));
    const res = await handleCronRequest(post(`Bearer ${SECRET}`), "test-job", deps);
    expect(res.status).toBe(500);
    expect(JSON.parse(logError.mock.calls[0]?.[0] ?? "{}").error).toBe("plain string");
  });
});

describe("scheduled jobs workflow", () => {
  // The audit of 2026-11-13 found jobs that were never scheduled on the deployed app (AU4). The plan step's own
  // script is run (with a fake Berlin clock), so a job only mentioned in a comment does not count (AU31).
  const workflow = readFileSync(
    new URL("../../../../.github/workflows/cron.yml", import.meta.url),
    "utf8",
  );
  const sweepTick = /- cron: "([^"]+)" # sweep tick/.exec(workflow)?.[1] ?? "";
  const mailTick = /- cron: "([^"]+)" # mail tick/.exec(workflow)?.[1] ?? "";
  /** The `run: |` block of the step with `id: plan`, unindented. */
  const planScript = (() => {
    const lines = workflow.slice(workflow.indexOf("id: plan")).split("\n");
    const start = lines.findIndex((l) => /^\s+run: \|$/.test(l)) + 1;
    const indent = /^\s*/.exec(lines[start] ?? "")?.[0].length ?? 0;
    const body: string[] = [];
    for (const line of lines.slice(start)) {
      if (line.trim() !== "" && (/^\s*/.exec(line)?.[0].length ?? 0) < indent) break;
      body.push(line.slice(indent));
    }
    return body.join("\n");
  })();

  /** The jobs the plan step picks at a Berlin wall-clock time (HHMM). */
  function plan(env: Record<string, string>, hhmm = "1000"): string[] {
    const dir = mkdtempSync(path.join(tmpdir(), "cron-plan-"));
    try {
      const output = path.join(dir, "out");
      writeFileSync(output, "");
      // `date` is the only clock the script reads: a function stands in for it.
      execFileSync("bash", ["-c", `date() { echo ${hhmm}; }\n${planScript}`], {
        env: { NODE_ENV: "test", PATH: process.env.PATH ?? "", GITHUB_OUTPUT: output, ...env },
        stdio: "pipe",
      });
      const line = readFileSync(output, "utf8").trim();
      expect(line).toMatch(/^jobs=\[/);
      return JSON.parse(line.slice("jobs=".length)) as string[];
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it("finds both ticks and the plan script", () => {
    expect(sweepTick).not.toBe("");
    expect(mailTick).not.toBe("");
    expect(planScript).toContain("GITHUB_OUTPUT");
  });

  it.each(Object.keys(JOBS))("schedules and offers %s", (name) => {
    // Offered for a manual run, and that run picks exactly it …
    expect(workflow).toMatch(new RegExp(`^\\s+- ${name}$`, "m"));
    expect(plan({ EVENT: "workflow_dispatch", INPUT_JOB: name })).toEqual([name]);
    // … and picked by some schedule tick during a Berlin day.
    const picked = new Set<string>();
    for (const schedule of [sweepTick, mailTick])
      for (const hhmm of ["0007", "0707", "0952", "1207", "2352"])
        for (const job of plan({ EVENT: "schedule", SCHEDULE: schedule }, hhmm)) picked.add(job);
    expect(picked).toContain(name);
  });

  it("runs the digest only between 07:00 and 11:59 Berlin", () => {
    const at = (hhmm: string) => plan({ EVENT: "schedule", SCHEDULE: sweepTick }, hhmm);
    expect(at("0652")).not.toContain("daily-digest");
    expect(at("0707")).toContain("daily-digest");
    expect(at("1152")).toContain("daily-digest");
    expect(at("1207")).not.toContain("daily-digest");
    expect(plan({ EVENT: "schedule", SCHEDULE: mailTick })).toEqual(["send-emails"]);
  });
});
