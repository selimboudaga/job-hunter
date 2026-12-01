import { Suspense } from "react";
import type { Metadata } from "next";
import { JobDetailScreen, JobDetailSkeleton } from "@/components/screens/JobDetailScreen";

export const metadata: Metadata = { title: "Job" };

/** `id` is a runtime param (no generateStaticParams), so it is read inside Suspense (Cache Components). */
export default function Page({ params }: PageProps<"/jobs/[id]">) {
  return (
    <Suspense fallback={<JobDetailSkeleton />}>
      {params.then(({ id }) => (
        <JobDetailScreen key={id} id={id} />
      ))}
    </Suspense>
  );
}
