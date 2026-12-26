import DashboardLayout from "@/components/DashboardLayout";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { BarChart, Bar, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer, PieChart, Pie, Cell } from "recharts";
import { Download, FileText, TrendingUp, AlertTriangle, Shield, Clock } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Spinner } from "@/components/ui/spinner";

const COLORS = ["#ef4444", "#f97316", "#eab308", "#22c55e"];

export default function ExecutiveSummary() {
  const attacksQuery = trpc.attacks.list.useQuery({ limit: 100 });
  const monitoringQuery = trpc.monitoring.summary.useQuery(undefined, { refetchInterval: 30000 });
  const mon = monitoringQuery.data;
  const totalAttacks = attacksQuery.data?.length || 0;

  const attackData = attacksQuery.data?.map((a: any) => ({
    date: new Date(a.startTime).toLocaleDateString(),
    count: 1,
  })) || [];

  // Aggregate by date
  const aggregatedData = attackData.reduce((acc: any, curr: any) => {
    const existing = acc.find((d: any) => d.date === curr.date);
    if (existing) {
      existing.count += 1;
    } else {
      acc.push(curr);
    }
    return acc;
  }, []);

  const severityDistribution = [
    { name: "Critical", value: attacksQuery.data?.filter((a: any) => a.severity === "critical").length || 0 },
    { name: "High", value: attacksQuery.data?.filter((a: any) => a.severity === "high").length || 0 },
    { name: "Medium", value: attacksQuery.data?.filter((a: any) => a.severity === "medium").length || 0 },
    { name: "Low", value: attacksQuery.data?.filter((a: any) => a.severity === "low").length || 0 },
  ];

  const typeDistribution = [
    { name: "Volumetric", value: attacksQuery.data?.filter((a: any) => a.type === "volumetric").length || 0 },
    { name: "Protocol", value: attacksQuery.data?.filter((a: any) => a.type === "protocol").length || 0 },
    { name: "Application-layer", value: attacksQuery.data?.filter((a: any) => a.type === "application_layer").length || 0 },
  ];

  const resolvedCount = attacksQuery.data?.filter((a: any) => a.status === "resolved").length || 0;
  const mitigatedCount = attacksQuery.data?.filter((a: any) => a.status === "mitigated").length || 0;
  const ongoingCount = attacksQuery.data?.filter((a: any) => a.status === "ongoing").length || 0;

  const timedAttacks = attacksQuery.data?.filter((a: any) => a.duration && a.duration > 0) ?? [];
  const avgResolutionTime =
    timedAttacks.length > 0
      ? timedAttacks.reduce((sum: number, a: any) => sum + Number(a.duration), 0) / timedAttacks.length / 60
      : null;

  const handleExportReport = () => {
    const report = `
DDoS DETECTION PLATFORM - EXECUTIVE SUMMARY REPORT
Generated: ${new Date().toLocaleString()}

=== ATTACK STATISTICS (Recent up to 100) ===
Total Attacks: ${totalAttacks}
Resolved: ${resolvedCount}
Mitigated: ${mitigatedCount}
Ongoing: ${ongoingCount}

=== ATTACK BREAKDOWN ===
By Severity:
- Critical: ${severityDistribution[0].value}
- High: ${severityDistribution[1].value}
- Medium: ${severityDistribution[2].value}
- Low: ${severityDistribution[3].value}

By Type:
- Volumetric: ${typeDistribution[0].value}
- Protocol: ${typeDistribution[1].value}
- Application-layer: ${typeDistribution[2].value}

=== PERFORMANCE METRICS ===
Average Resolution Time: ${avgResolutionTime !== null ? `${avgResolutionTime.toFixed(2)} minutes` : "N/A"}
Process Uptime: ${mon ? `${mon.health.uptime}s (${mon.health.status})` : "N/A"}
API Avg Latency: ${mon ? `${mon.metrics.apiMetrics.avgLatency}ms (error rate ${mon.metrics.apiMetrics.errorRate.toFixed(2)}%)` : "N/A"}
Webhook Deliveries: ${mon ? `${mon.metrics.webhookMetrics.deliveries} ok / ${mon.metrics.webhookMetrics.failures} failed` : "N/A"}
ML Model Baseline: Synthetic IsolationForest (not yet evaluated on labeled production flows)

=== RECOMMENDATIONS ===
1. Increase rate limiting thresholds for high-traffic endpoints
2. Implement geographic blocking for high-risk regions
3. Review and update mitigation rules quarterly
4. Conduct security awareness training for team members
    `;

    const element = document.createElement("a");
    element.setAttribute("href", "data:text/plain;charset=utf-8," + encodeURIComponent(report));
    element.setAttribute("download", `ddos-report-${new Date().toISOString().split("T")[0]}.txt`);
    element.style.display = "none";
    document.body.appendChild(element);
    element.click();
    document.body.removeChild(element);
  };

  return (
    <DashboardLayout>
      <div className="space-y-8">
        {/* Header */}
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-3xl font-bold text-foreground">Executive Summary</h1>
            <p className="text-muted-foreground mt-1">High-level overview of security posture and incident metrics</p>
          </div>
          <Button onClick={handleExportReport} className="gap-2">
            <Download className="w-4 h-4" />
            Export Report
          </Button>
        </div>

        {/* Live Runtime Health Row */}
        {mon && (
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <Card className="card-elevated">
              <CardHeader className="pb-2">
                <CardTitle className="text-xs font-mono uppercase text-muted-foreground">Process Uptime</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold font-mono text-[#c5a880]">{Math.floor(mon.health.uptime / 60)}m {mon.health.uptime % 60}s</div>
                <p className="text-[11px] font-mono text-muted-foreground mt-1">Status: {mon.health.status} · Heap {mon.health.checks.system.memoryUsage}%</p>
              </CardContent>
            </Card>
            <Card className="card-elevated">
              <CardHeader className="pb-2">
                <CardTitle className="text-xs font-mono uppercase text-muted-foreground">API Avg Latency</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold font-mono text-[#c5a880]">{mon.metrics.apiMetrics.avgLatency} ms</div>
                <p className="text-[11px] font-mono text-muted-foreground mt-1">{mon.metrics.apiMetrics.requests} reqs · {mon.metrics.apiMetrics.errorRate.toFixed(1)}% 5xx</p>
              </CardContent>
            </Card>
            <Card className="card-elevated">
              <CardHeader className="pb-2">
                <CardTitle className="text-xs font-mono uppercase text-muted-foreground">WebSockets &amp; ML</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold font-mono text-[#c5a880]">{mon.platform.mlStatus.toUpperCase()}</div>
                <p className="text-[11px] font-mono text-muted-foreground mt-1">{mon.platform.wsConnections} active WS · model {mon.platform.mlModelLoaded ? "loaded" : "offline"}</p>
              </CardContent>
            </Card>
            <Card className="card-elevated">
              <CardHeader className="pb-2">
                <CardTitle className="text-xs font-mono uppercase text-muted-foreground">Webhook Delivery</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold font-mono text-[#c5a880]">{mon.metrics.webhookMetrics.deliveries} / {mon.metrics.webhookMetrics.deliveries + mon.metrics.webhookMetrics.failures}</div>
                <p className="text-[11px] font-mono text-muted-foreground mt-1">Succeeded since server boot</p>
              </CardContent>
            </Card>
          </div>
        )}

        {/* Key Metrics */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <Card className="card-elevated">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                <AlertTriangle className="w-4 h-4" />
                Total Attacks
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="text-3xl font-bold">{totalAttacks}</div>
              <p className="text-xs text-muted-foreground mt-1">Recent records (max 100)</p>
            </CardContent>
          </Card>

          <Card className="card-elevated">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                <Shield className="w-4 h-4" />
                Resolved
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="text-3xl font-bold text-green-600">{resolvedCount}</div>
              <p className="text-xs text-muted-foreground mt-1">{totalAttacks > 0 ? `${((resolvedCount / totalAttacks) * 100).toFixed(1)}% success rate` : "N/A"}</p>
            </CardContent>
          </Card>

          <Card className="card-elevated">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                <Clock className="w-4 h-4" />
                Avg Resolution
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="text-3xl font-bold">{avgResolutionTime !== null ? `${avgResolutionTime.toFixed(1)}m` : "N/A"}</div>
              <p className="text-xs text-muted-foreground mt-1">Average time to resolve</p>
            </CardContent>
          </Card>

          <Card className="card-elevated">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                <TrendingUp className="w-4 h-4" />
                Mitigated Share
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="text-3xl font-bold text-green-600">
                {totalAttacks > 0 ? `${(((resolvedCount + mitigatedCount) / totalAttacks) * 100).toFixed(1)}%` : "N/A"}
              </div>
              <p className="text-xs text-muted-foreground mt-1">Resolved + mitigated of loaded</p>
            </CardContent>
          </Card>
        </div>

        {/* Charts */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Card className="card-elevated">
            <CardHeader>
              <CardTitle>Attack Frequency (Recent 100)</CardTitle>
              <CardDescription>Daily attack incident count</CardDescription>
            </CardHeader>
            <CardContent>
              {attacksQuery.isLoading ? (
                <div className="flex justify-center py-8">
                  <Spinner />
                </div>
              ) : aggregatedData.length > 0 ? (
                <ResponsiveContainer width="100%" height={250}>
                  <BarChart data={aggregatedData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                    <XAxis dataKey="date" stroke="var(--muted-foreground)" />
                    <YAxis stroke="var(--muted-foreground)" />
                    <Tooltip contentStyle={{ backgroundColor: "var(--card)", border: "1px solid var(--border)" }} />
                    <Bar dataKey="count" fill="#ef4444" />
                  </BarChart>
                </ResponsiveContainer>
              ) : (
                <div className="text-center text-muted-foreground py-8">No data available</div>
              )}
            </CardContent>
          </Card>

          <Card className="card-elevated">
            <CardHeader>
              <CardTitle>Attack Status Distribution</CardTitle>
              <CardDescription>Resolution status breakdown</CardDescription>
            </CardHeader>
            <CardContent>
              {attacksQuery.isLoading ? (
                <div className="flex justify-center py-8">
                  <Spinner />
                </div>
              ) : (
                <ResponsiveContainer width="100%" height={250}>
                  <PieChart>
                    <Pie
                      data={[
                        { name: "Resolved", value: resolvedCount, color: "#22c55e" },
                        { name: "Mitigated", value: mitigatedCount, color: "#eab308" },
                        { name: "Ongoing", value: ongoingCount, color: "#ef4444" },
                      ].filter((entry) => entry.value > 0)}
                      cx="50%"
                      cy="50%"
                      labelLine={false}
                      label={({ name, value }) => (value > 0 ? `${name}: ${value}` : "")}
                      outerRadius={80}
                      fill="#8884d8"
                      dataKey="value"
                    >
                      {[
                        { name: "Resolved", value: resolvedCount, color: "#22c55e" },
                        { name: "Mitigated", value: mitigatedCount, color: "#eab308" },
                        { name: "Ongoing", value: ongoingCount, color: "#ef4444" },
                      ]
                        .filter((entry) => entry.value > 0)
                        .map((entry) => (
                          <Cell key={entry.name} fill={entry.color} />
                        ))}
                    </Pie>
                    <Tooltip contentStyle={{ backgroundColor: "var(--card)", border: "1px solid var(--border)", color: "var(--foreground)" }} />
                  </PieChart>
                </ResponsiveContainer>
              )}
            </CardContent>
          </Card>

          <Card className="card-elevated">
            <CardHeader>
              <CardTitle>Attack Severity Distribution</CardTitle>
              <CardDescription>Breakdown by severity level</CardDescription>
            </CardHeader>
            <CardContent>
              {attacksQuery.isLoading ? (
                <div className="flex justify-center py-8">
                  <Spinner />
                </div>
              ) : (
                <ResponsiveContainer width="100%" height={250}>
                  <PieChart>
                    <Pie
                      data={severityDistribution.filter((entry) => entry.value > 0)}
                      cx="50%"
                      cy="50%"
                      labelLine={false}
                      label={({ name, value }) => (value > 0 ? `${name}: ${value}` : "")}
                      outerRadius={80}
                      fill="#8884d8"
                      dataKey="value"
                    >
                      {severityDistribution
                        .filter((entry) => entry.value > 0)
                        .map((entry, index) => (
                          <Cell key={entry.name} fill={COLORS[index % COLORS.length]} />
                        ))}
                    </Pie>
                    <Tooltip contentStyle={{ backgroundColor: "var(--card)", border: "1px solid var(--border)", color: "var(--foreground)" }} />
                  </PieChart>
                </ResponsiveContainer>
              )}
            </CardContent>
          </Card>

          <Card className="card-elevated">
            <CardHeader>
              <CardTitle>Attack Type Distribution</CardTitle>
              <CardDescription>Breakdown by attack classification</CardDescription>
            </CardHeader>
            <CardContent>
              {attacksQuery.isLoading ? (
                <div className="flex justify-center py-8">
                  <Spinner />
                </div>
              ) : (
                <ResponsiveContainer width="100%" height={250}>
                  <BarChart data={typeDistribution}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                    <XAxis dataKey="name" stroke="var(--muted-foreground)" />
                    <YAxis stroke="var(--muted-foreground)" />
                    <Tooltip contentStyle={{ backgroundColor: "var(--card)", border: "1px solid var(--border)" }} />
                    <Bar dataKey="value" fill="#0ea5e9" />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </CardContent>
          </Card>
        </div>

        {/* Recommendations */}
        <Card className="card-elevated">
          <CardHeader>
            <CardTitle>General Best-Practice Checklist</CardTitle>
            <CardDescription>Static recommendations (not automatically derived from live metrics)</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              <div className="flex gap-3 p-3 border border-border rounded-lg">
                <div className="flex-shrink-0 w-2 h-2 rounded-full bg-red-600 mt-1.5" />
                <div>
                  <p className="font-medium text-sm">Increase Rate Limiting</p>
                  <p className="text-xs text-muted-foreground mt-1">High-traffic endpoints require stricter rate limiting thresholds to prevent application-layer attacks</p>
                </div>
              </div>
              <div className="flex gap-3 p-3 border border-border rounded-lg">
                <div className="flex-shrink-0 w-2 h-2 rounded-full bg-orange-600 mt-1.5" />
                <div>
                  <p className="font-medium text-sm">Geographic Blocking Review</p>
                  <p className="text-xs text-muted-foreground mt-1">Implement geographic blocking for regions with high attack frequency and low legitimate traffic</p>
                </div>
              </div>
              <div className="flex gap-3 p-3 border border-border rounded-lg">
                <div className="flex-shrink-0 w-2 h-2 rounded-full bg-yellow-600 mt-1.5" />
                <div>
                  <p className="font-medium text-sm">Quarterly Rule Updates</p>
                  <p className="text-xs text-muted-foreground mt-1">Review and update mitigation rules quarterly to adapt to evolving threat landscape</p>
                </div>
              </div>
              <div className="flex gap-3 p-3 border border-border rounded-lg">
                <div className="flex-shrink-0 w-2 h-2 rounded-full bg-green-600 mt-1.5" />
                <div>
                  <p className="font-medium text-sm">Security Training</p>
                  <p className="text-xs text-muted-foreground mt-1">Conduct quarterly security awareness training for team members on incident response procedures</p>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    </DashboardLayout>
  );
}
