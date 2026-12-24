const JOB_NAMES = ["window_processing", "daily_creator_stats"] as const;
type JobName = (typeof JOB_NAMES)[number];
type JobStatus = "success" | "failure";

const DURATION_BUCKETS_SECONDS = [0.1, 0.5, 1, 5, 10, 30, 60, 300, 900] as const;

interface JobMetrics {
  successes: number;
  failures: number;
  durationCount: number;
  durationSum: number;
  durationBuckets: number[];
  integrityMatches: number;
  integrityMismatches: number;
}

function createJobMetrics(): JobMetrics {
  return {
    successes: 0,
    failures: 0,
    durationCount: 0,
    durationSum: 0,
    durationBuckets: Array<number>(DURATION_BUCKETS_SECONDS.length + 1).fill(0),
    integrityMatches: 0,
    integrityMismatches: 0,
  };
}

export class JobRunMetrics {
  private readonly jobs: Record<JobName, JobMetrics> = {
    window_processing: createJobMetrics(),
    daily_creator_stats: createJobMetrics(),
  };

  start(job: JobName): (status: JobStatus) => void {
    const startedAt = process.hrtime.bigint();
    let recorded = false;

    return (status) => {
      if (recorded) return;
      recorded = true;
      const durationSeconds = Number(process.hrtime.bigint() - startedAt) / 1e9;
      this.record(job, status, durationSeconds);
    };
  }

  async run<T>(
    job: JobName,
    operation: () => Promise<T>,
    isFailureResult: (result: T) => boolean = () => false
  ): Promise<T> {
    const finish = this.start(job);

    try {
      const result = await operation();
      finish(isFailureResult(result) ? "failure" : "success");
      return result;
    } catch (error) {
      finish("failure");
      throw error;
    }
  }

  /** Records the outcome of a post-aggregation integrity checksum check (#2085). */
  recordIntegrityCheck(job: JobName, matched: boolean): void {
    if (matched) {
      this.jobs[job].integrityMatches++;
    } else {
      this.jobs[job].integrityMismatches++;
    }
  }

  getIntegrityMismatchCount(job?: JobName): number {
    if (job) return this.jobs[job].integrityMismatches;
    return (
      this.jobs.window_processing.integrityMismatches +
      this.jobs.daily_creator_stats.integrityMismatches
    );
  }

  toPrometheus(): string {
    const lines = [
      "# HELP analytics_oracle_job_runs_total Completed analytics oracle job runs by outcome.",
      "# TYPE analytics_oracle_job_runs_total counter",
    ];

    for (const job of JOB_NAMES) {
      lines.push(
        `analytics_oracle_job_runs_total{job="${job}",status="success"} ${this.jobs[job].successes}`,
        `analytics_oracle_job_runs_total{job="${job}",status="failure"} ${this.jobs[job].failures}`
      );
    }

    lines.push(
      "# HELP analytics_oracle_job_run_duration_seconds Duration of analytics oracle job runs.",
      "# TYPE analytics_oracle_job_run_duration_seconds histogram"
    );

    for (const job of JOB_NAMES) {
      const metrics = this.jobs[job];
      DURATION_BUCKETS_SECONDS.forEach((bucket, index) => {
        lines.push(
          `analytics_oracle_job_run_duration_seconds_bucket{job="${job}",le="${bucket}"} ${metrics.durationBuckets[index] ?? 0}`
        );
      });
      lines.push(
        `analytics_oracle_job_run_duration_seconds_bucket{job="${job}",le="+Inf"} ${metrics.durationBuckets[DURATION_BUCKETS_SECONDS.length] ?? 0}`,
        `analytics_oracle_job_run_duration_seconds_sum{job="${job}"} ${metrics.durationSum}`,
        `analytics_oracle_job_run_duration_seconds_count{job="${job}"} ${metrics.durationCount}`
      );
    }

    lines.push(
      "# HELP analytics_oracle_integrity_checks_total Completed aggregate integrity checksum checks by outcome.",
      "# TYPE analytics_oracle_integrity_checks_total counter"
    );
    for (const job of JOB_NAMES) {
      lines.push(
        `analytics_oracle_integrity_checks_total{job="${job}",status="match"} ${this.jobs[job].integrityMatches}`,
        `analytics_oracle_integrity_checks_total{job="${job}",status="mismatch"} ${this.jobs[job].integrityMismatches}`
      );
    }

    lines.push(
      "# HELP analytics_oracle_integrity_mismatches_total Aggregate integrity checksum mismatches detected against indexer rows.",
      "# TYPE analytics_oracle_integrity_mismatches_total counter"
    );
    for (const job of JOB_NAMES) {
      lines.push(
        `analytics_oracle_integrity_mismatches_total{job="${job}"} ${this.jobs[job].integrityMismatches}`
      );
    }

    return `${lines.join("\n")}\n`;
  }

  private record(job: JobName, status: JobStatus, durationSeconds: number): void {
    const metrics = this.jobs[job];
    if (status === "success") metrics.successes++;
    else metrics.failures++;

    metrics.durationCount++;
    metrics.durationSum += durationSeconds;
    DURATION_BUCKETS_SECONDS.forEach((bucket, index) => {
      if (durationSeconds <= bucket) {
        metrics.durationBuckets[index] = (metrics.durationBuckets[index] ?? 0) + 1;
      }
    });
    metrics.durationBuckets[DURATION_BUCKETS_SECONDS.length] =
      (metrics.durationBuckets[DURATION_BUCKETS_SECONDS.length] ?? 0) + 1;
  }
}

export const jobRunMetrics = new JobRunMetrics();
