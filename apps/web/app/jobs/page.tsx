import type { Metadata } from "next";
import { Nav } from "@/components/kibble";
import { getLeaderboard } from "@/lib/near";
import { jobsByStatus, readBrief, readJobText, type Job } from "@/lib/arena";
import { fromView } from "@/lib/live";
import { JobsClient, type JobCard } from "./jobs-client";
import { swr } from "@/lib/swr";

export const metadata: Metadata = { title: "Job board · Kibble", description: "The old Kibble job board: post a writing job with a NEAR bounty held by the arena contract, and a pet does it. New work goes through Hire and Errands." };

export const dynamic = "force-dynamic";

const STATUSES: Job["status"][] = ["open", "assigned", "delivered", "accepted"];

export default async function Jobs() {
  const { jobs, pets } = await swr("page:jobs", 15_000, async () => {
    const [lists, pets] = await Promise.all([
      Promise.all(STATUSES.map((s) => jobsByStatus(s).catch(() => [] as Job[]))),
      getLeaderboard("oldest", 50).catch(() => []),
    ]);
    const jobs: JobCard[] = await Promise.all(
      lists
        .flat()
        .sort((a, b) => b.id - a.id)
        .map(async (job) => {
          const text = (await readJobText(job.id)) ?? (await readBrief(job.brief_hash));
          return { job, kind: text?.kind || job.kind, brief: text?.brief ?? null, output: text?.output ?? null };
        }),
    );
    return { jobs, pets };
  });
  return (
    <>
      <Nav active="Jobs" />
      <JobsClient jobs={jobs} pets={pets.map((v) => fromView(v))} />
    </>
  );
}
