import "server-only";
import { after } from "next/server";

/** Runs a task after the response is sent (or right away when outside a request scope). */
export function runInBackground(task: () => Promise<unknown>) {
  const wrapped = () => task().catch((e) => console.error("[background]", e));
  try {
    after(wrapped);
  } catch {
    void wrapped();
  }
}
