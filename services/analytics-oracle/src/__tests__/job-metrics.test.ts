import { JobRunMetrics } from "../job-metrics.js";

describe("JobRunMetrics", () => {
  it("exports run outcomes and duration histograms in Prometheus format", async () => {
    const metrics = new JobRunMetrics();

    await metrics.run("window_processing", async () => undefined);
    await metrics.run(
      "daily_creator_stats",
      async () => false,
      (succeeded) => !succeeded
    );
    await expect(
      metrics.run("window_processing", async () => {
        throw new Error("RPC unavailable");
      })
    ).rejects.toThrow("RPC unavailable");

    const output = metrics.toPrometheus();
    expect(output).toContain(
      'analytics_oracle_job_runs_total{job="window_processing",status="success"} 1'
    );
    expect(output).toContain(
      'analytics_oracle_job_runs_total{job="window_processing",status="failure"} 1'
    );
    expect(output).toContain(
      'analytics_oracle_job_runs_total{job="daily_creator_stats",status="failure"} 1'
    );
    expect(output).toContain(
      'analytics_oracle_job_run_duration_seconds_bucket{job="window_processing",le="+Inf"} 2'
    );
    expect(output).toContain(
      'analytics_oracle_job_run_duration_seconds_count{job="daily_creator_stats"} 1'
    );
    expect(output).toContain(
      'analytics_oracle_integrity_mismatches_total{job="window_processing"} 0'
    );
    metrics.recordIntegrityCheck("window_processing", false);
    expect(metrics.toPrometheus()).toContain(
      'analytics_oracle_integrity_mismatches_total{job="window_processing"} 1'
    );
  });
});
