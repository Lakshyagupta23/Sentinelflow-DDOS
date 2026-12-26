import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { exportToCSV, exportToJSON } from "@/lib/export";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { BarChart, Bar, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer, PieChart, Pie, Cell } from "recharts";
import { Download, BarChart3 } from "lucide-react";
import DashboardLayout from "@/components/DashboardLayout";

const RANGE_TO_DAYS: Record<string, number> = { "7d": 7, "30d": 30, "90d": 90, "1y": 365 };
const COLORS = ["#c5a880", "#8a9a86", "#e6955a", "#e05a5a"];

export default function AnalyticsDashboard() {
  const [timeRange, setTimeRange] = useState<"7d" | "30d" | "90d" | "1y">("30d");
  const days = RANGE_TO_DAYS[timeRange];
  const query = trpc.analytics.summary.useQuery({ days });
  const data = query.data;

  const handleExportJSON = () => {
    if (!data) return;
    exportToJSON([data], `sentinelflow-analytics-${timeRange}`);
  };

  const handleExportCSV = () => {
    if (!data || data.timeSeries.length === 0) return;
    exportToCSV(data.timeSeries, `sentinelflow-analytics-${timeRange}`);
  };

  return (
    <DashboardLayout>
      <div className="space-y-8">
        <div className="border-l-2 border-[#c5a880] pl-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-serif text-[#c5a880] uppercase tracking-wider mb-1">Metrics Analytics</h1>
            <p className="text-xs text-muted-foreground font-mono">
              Live SQL aggregates from attacks and mitigation_rules over the last {days} days (zero simulated numbers)
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Select value={timeRange} onValueChange={(v) => setTimeRange(v as any)}>
              <SelectTrigger className="w-28 rounded-none bg-[#13151a]/25 border-[#c5a880]/15 text-xs font-mono h-8">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="rounded-none bg-[#13151a] border-[#c5a880]/15 font-mono text-xs">
                <SelectItem value="7d">7 Days</SelectItem>
                <SelectItem value="30d">30 Days</SelectItem>
                <SelectItem value="90d">90 Days</SelectItem>
                <SelectItem value="1y">1 Year</SelectItem>
              </SelectContent>
            </Select>
            <Button onClick={handleExportJSON} disabled={!data} variant="outline" size="sm" className="rounded-none border-[#c5a880]/30 font-mono text-[10px] uppercase h-8">
              <Download className="w-3.5 h-3.5 mr-1" /> JSON
            </Button>
            <Button onClick={handleExportCSV} disabled={!data || data.timeSeries.length === 0} variant="outline" size="sm" className="rounded-none border-[#c5a880]/30 font-mono text-[10px] uppercase h-8">
              <Download className="w-3.5 h-3.5 mr-1" /> CSV
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          <Card className="rounded-none border-[#c5a880]/15 bg-[#13151a]/30 p-4">
            <p className="text-[10px] font-mono text-muted-foreground uppercase">Recorded Attacks</p>
            <div className="text-2xl font-bold font-serif text-[#c5a880] mt-1">{data?.totalAttacks ?? 0}</div>
            <p className="text-[10px] font-mono text-muted-foreground mt-1">{data?.ongoingAttacks ?? 0} ongoing</p>
          </Card>
          <Card className="rounded-none border-[#c5a880]/15 bg-[#13151a]/30 p-4">
            <p className="text-[10px] font-mono text-muted-foreground uppercase">Mitigated / Resolved</p>
            <div className="text-2xl font-bold font-serif text-[#c5a880] mt-1">{data?.mitigatedAttacks ?? 0}</div>
            <p className="text-[10px] font-mono text-[#8a9a86] mt-1">{data?.mitigationRate ?? 0}% containment rate</p>
          </Card>
          <Card className="rounded-none border-[#c5a880]/15 bg-[#13151a]/30 p-4">
            <p className="text-[10px] font-mono text-muted-foreground uppercase">Active Mitigation Rules</p>
            <div className="text-2xl font-bold font-serif text-[#c5a880] mt-1">{data?.activeRules ?? 0}</div>
            <p className="text-[10px] font-mono text-muted-foreground mt-1">Peak: {data?.peakTrafficGbps ?? 0} Gbps</p>
          </Card>
          <Card className="rounded-none border-[#c5a880]/15 bg-[#13151a]/30 p-4">
            <p className="text-[10px] font-mono text-muted-foreground uppercase">Avg Duration</p>
            <div className="text-2xl font-bold font-serif text-[#c5a880] mt-1">{data?.avgDurationSec ?? 0}s</div>
            <p className="text-[10px] font-mono text-muted-foreground mt-1">Computed from DB duration column</p>
          </Card>
        </div>

        {query.isLoading ? (
          <Card className="rounded-none border-[#c5a880]/15 bg-[#13151a]/30 p-10 text-center font-mono text-xs text-muted-foreground">
            Querying live database analytics...
          </Card>
        ) : !data || data.totalAttacks === 0 ? (
          <Card className="rounded-none border-[#c5a880]/15 bg-[#13151a]/30 p-10 text-center">
            <BarChart3 className="w-8 h-8 mx-auto text-[#c5a880]/50 mb-3" />
            <p className="font-mono text-xs text-muted-foreground">
              No attacks recorded in the last {days} days. Ingest telemetry via POST /api/ingest/telemetry or record an incident to populate charts.
            </p>
          </Card>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card className="rounded-none border-[#c5a880]/15 bg-[#13151a]/30">
              <CardHeader>
                <CardTitle className="font-serif text-base text-[#c5a880]">Daily Attack &amp; Resolution Trend</CardTitle>
                <CardDescription className="text-xs font-mono">Grouped by start date from MySQL attacks table</CardDescription>
              </CardHeader>
              <CardContent className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={data.timeSeries}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#2a2d35" />
                    <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 10 }} />
                    <Tooltip contentStyle={{ backgroundColor: "var(--card)", border: "1px solid var(--border)", color: "var(--foreground)" }} />
                    <Legend />
                    <Line type="monotone" dataKey="attacks" stroke="#e05a5a" name="Attacks" />
                    <Line type="monotone" dataKey="mitigated" stroke="#d9c06c" name="Mitigated" />
                    <Line type="monotone" dataKey="resolved" stroke="#8a9a86" name="Resolved" />
                  </LineChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>

            <Card className="rounded-none border-[#c5a880]/15 bg-[#13151a]/30">
              <CardHeader>
                <CardTitle className="font-serif text-base text-[#c5a880]">Distribution by Attack Type</CardTitle>
                <CardDescription className="text-xs font-mono">Exact counts from attacks.type</CardDescription>
              </CardHeader>
              <CardContent className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={data.byType} dataKey="count" nameKey="name" outerRadius={90} label>
                      {data.byType.map((_, idx) => (
                        <Cell key={idx} fill={COLORS[idx % COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip contentStyle={{ backgroundColor: "var(--card)", border: "1px solid var(--border)", color: "var(--foreground)" }} />
                    <Legend />
                  </PieChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>

            <Card className="rounded-none border-[#c5a880]/15 bg-[#13151a]/30 lg:col-span-2">
              <CardHeader>
                <CardTitle className="font-serif text-base text-[#c5a880]">Active Mitigation Rules by Type</CardTitle>
              </CardHeader>
              <CardContent className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.byRuleType}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#2a2d35" />
                    <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 10 }} />
                    <Tooltip contentStyle={{ backgroundColor: "var(--card)", border: "1px solid var(--border)", color: "var(--foreground)" }} />
                    <Bar dataKey="count" fill="#c5a880" name="Active Rules" />
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
