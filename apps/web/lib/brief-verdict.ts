/** `retry`: the check itself couldn't run (an outage), so nothing is wrong with the brief: try again later. */
export type BriefVerdict = { ok: true } | { ok: false; reason: string; retry?: boolean };

/** The screener's one line, read strictly: only a clean "OK" passes; anything else is a no. */
export function readVerdict(text: string): BriefVerdict {
  const line = text.replace(/<think>[\s\S]*?<\/think>/g, "").trim().split("\n")[0]?.trim() ?? "";
  if (/^ok\.?$/i.test(line)) return { ok: true };
  const why = line.replace(/^no\s*[:.-]?\s*/i, "").trim().slice(0, 180);
  return { ok: false, reason: why && /^no\b/i.test(line) ? why : "Your pet can't take this job as written. Try describing a short piece of writing." };
}
