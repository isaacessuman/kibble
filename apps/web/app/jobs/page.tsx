import { Nav } from "@/components/kibble";
import { getLeaderboard } from "@/lib/near";
import { jobsByStatus, readBrief, readJobText, type Job } from "@/lib/arena";
import { fromView } from "@/lib/live";
import { JobsClient, type JobCard } from "./jobs-client";

export const dynamic = "force-dynamic";

const STATUSES: Job["status"][] = ["open", "assigned", "delivered", "accepted"];

export default async function Jobs() {
  const [lists, pets] = await Promise.all([
    Promise.all(STATUSES.map((s) => jobsByStatus(s).catch(() => [] as Job[]))),
    getLeaderboard("oldest", 50).catch(() => []),
  ]);
  const jobs: JobCard[] = lists
    .flat()
    .sort((a, b) => b.id - a.id)
    .map((job) => {
      const text = readJobText(job.id) ?? readBrief(job.brief_hash);
      return { job, brief: text?.brief ?? null, output: text?.output ?? null };
    });
  return (
    <>
      <Nav active="Jobs" />
      <JobsClient jobs={jobs} pets={pets.map((v) => fromView(v))} />
    </>
  );
}
