import { useState, useEffect } from "react";
import { useAuth } from "@/_core/hooks/useAuth";
import { useRealtimeUpdates } from "@/hooks/useRealtimeUpdates";
import { trpc } from "@/lib/trpc";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { AlertCircle, Zap, Activity, TrendingUp, Pause, Play, Clock } from "lucide-react";
import DashboardLayout from "@/components/DashboardLayout";

function formatTimestamp(raw: unknown): string {
  if (!raw) return "Unknown";
  const d = raw instanceof Date ? raw : new Date(String(raw));
  return Number.isNaN(d.getTime()) ? String(raw) : d.toLocaleTimeString();
}

export default function RealtimeUpdates() {
  const { user } = useAuth();
  const [isLive, setIsLive] = useState(true);
  const [updateInterval] = useState(5000);
  const [lastUpdate, setLastUpdate] = useState<Date | null>(null);
  const [attacks, setAttacks] = useState<any[]>([]);
  const [metrics, setMetrics] = useState<any[]>([]);
  const [alerts, setAlerts] = useState<any[]>([]);

  const attacksQuery = trpc.attacks.list.useQuery({ limit: 10 }, { enabled: Boolean(user) });
  const trafficQuery = trpc.traffic.recent.useQuery({ limit: 12 }, { enabled: Boolean(user) });
  const alertsQuery = trpc.alerts.list.useQuery({ limit: 10 }, { enabled: Boolean(user) });

  useEffect(() => {
    if (attacksQuery.data) {
      setAttacks(attacksQuery.data);
      setLastUpdate(new Date());
    }
  }, [attacksQuery.data]);

  useEffect(() => {
    if (trafficQuery.data) {
      setMetrics(trafficQuery.data.slice().reverse());
      setLastUpdate(new Date());
    }
  }, [trafficQuery.data]);

  useEffect(() => {
    if (alertsQuery.data) {
      setAlerts(alertsQuery.data);
      setLastUpdate(new Date());
    }
  }, [alertsQuery.data]);

  // Use WebSocket for real-time updates
  const { isConnected, connectionStatus } = useRealtimeUpdates({
    channels: ["attacks", "metrics", "alerts"],
    onMessage: (message) => {
      if (!isLive) return;
      if (message.type === "attack_update" && message.data) {
        setAttacks((prev) => [message.data, ...prev.slice(0, 9)]);
        setLastUpdate(new Date());
      } else if (message.type === "metrics_update" && message.data) {
        setMetrics((prev) => [...prev.slice(-11), message.data]);
        setLastUpdate(new Date());
      } else if (message.type === "alert" && message.data) {
        setAlerts((prev) => [message.data, ...prev.slice(0, 9)]);
        setLastUpdate(new Date());
      }
    },
    autoConnect: true,
  });

  // Fallback silent polling when WebSocket is disconnected
  useEffect(() => {
    if (!isLive || isConnected) return;

    const interval = setInterval(() => {
      void attacksQuery.refetch();
      void trafficQuery.refetch();
      void alertsQuery.refetch();
      setLastUpdate(new Date());
    }, updateInterval);

    return () => clearInterval(interval);
  }, [isLive, updateInterval, isConnected]);

  const peakTraffic = metrics.reduce((max, m) => Math.max(max, parseFloat(String(m.trafficVolume ?? m.traffic ?? 0)) || 0), 0);
  const latestRate = metrics.length > 0 ? parseFloat(String(metrics[metrics.length - 1].requestRate ?? metrics[metrics.length - 1].requests ?? 0)) || 0 : 0;
  const activeCount = attacks.filter((a) => a.status === "ongoing").length;
  const mitigatedCount = attacks.filter((a) => a.status === "mitigated" || a.status === "resolved").length;
  const mitigationRatio = attacks.length > 0 ? `${((mitigatedCount / attacks.length) * 100).toFixed(1)}%` : "No data";
  const maxBar = Math.max(peakTraffic, 1);

  const getSeverityColor = (severity: string) => {
    switch (severity.toLowerCase()) {
      case "critical":
        return "border-[#e05a5a]/30 text-[#e05a5a] bg-[#e05a5a]/5 rounded-none font-mono text-[9px] uppercase px-1.5 py-0.5";
      case "high":
        return "border-[#e6955a]/30 text-[#e6955a] bg-[#e6955a]/5 rounded-none font-mono text-[9px] uppercase px-1.5 py-0.5";
      case "medium":
        return "border-[#d9c06c]/30 text-[#d9c06c] bg-[#d9c06c]/5 rounded-none font-mono text-[9px] uppercase px-1.5 py-0.5";
      case "low":
        return "border-[#8a9a86]/30 text-[#8a9a86] bg-[#8a9a86]/5 rounded-none font-mono text-[9px] uppercase px-1.5 py-0.5";
      default:
        return "border-[#64748b]/30 text-[#64748b] bg-[#64748b]/5 rounded-none font-mono text-[9px] uppercase px-1.5 py-0.5";
    }
  };

  const getTypeIcon = (type: string) => {
    switch (type) {
      case "attack_detected":
        return <AlertCircle className="w-3.5 h-3.5" />;
      case "traffic_spike":
        return <TrendingUp className="w-3.5 h-3.5" />;
      case "anomaly":
        return <Zap className="w-3.5 h-3.5" />;
      default:
        return <Activity className="w-3.5 h-3.5" />;
    }
  };

  return (
    <DashboardLayout>
      <div className="space-y-8">
        {/* Header */}
        <div className="animate-fade-in-up border-l-2 border-[#c5a880] pl-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <h1 className="text-3xl font-serif text-[#c5a880] uppercase tracking-wider mb-1">Real-Time Telemetry</h1>
              <p className="text-xs text-muted-foreground">Live threat intelligence parser and active network metrics</p>
            </div>
            <div className="flex items-center gap-6">
              <div className="text-right">
                <p className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">WebSocket Status</p>
                <div className="flex items-center gap-2 justify-end mt-0.5">
                  <div
                    className={`w-1.5 h-1.5 rounded-full ${
                      isConnected ? "bg-green-500 animate-pulse" : "bg-red-500"
                    }`}
                  />
                  <p className="text-xs font-mono text-[#c5a880] uppercase">{connectionStatus}</p>
                </div>
              </div>
              <div className="text-right">
                <p className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Last Packet Sync</p>
                <p className="text-xs font-mono text-[#c5a880] mt-0.5">{lastUpdate ? lastUpdate.toLocaleTimeString() : "Waiting..."}</p>
              </div>
              <Button
                variant="outline"
                size="sm"
                className="border-[#c5a880]/30 hover:bg-[#c5a880]/5 text-[#c5a880] rounded-none font-mono text-[10px] uppercase px-4 h-8"
                onClick={() => setIsLive(!isLive)}
              >
                {isLive ? (
                  <>
                    <Pause className="w-3 h-3 mr-1.5" />
                    Pause
                  </>
                ) : (
                  <>
                    <Play className="w-3 h-3 mr-1.5" />
                    Resume
                  </>
                )}
              </Button>
            </div>
          </div>
        </div>

        {/* Live Status Indicator */}
        <div className="flex items-center gap-2 font-mono text-[10px] uppercase text-muted-foreground border-b border-[#c5a880]/10 pb-4">
          <div className={`w-2 h-2 rounded-none ${isLive ? "bg-green-500 animate-pulse" : "bg-slate-500"}`} />
          <span>
            {isLive ? "Live Stream Active" : "Telemetry Paused"} • Poll sync interval: {updateInterval / 1000}s
          </span>
        </div>

        {/* Grid Layout */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Active Attacks */}
          <Card className="lg:col-span-2 glass-card rounded-none">
            <CardHeader className="border-b border-[#c5a880]/10 pb-4">
              <CardTitle className="text-[#c5a880] font-serif text-sm tracking-wider uppercase flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-[#e05a5a]" />
                Ingress Threat Vector Stream
              </CardTitle>
            </CardHeader>
            <CardContent className="pt-6">
              <div className="space-y-3">
                {attacks.length === 0 && (
                  <p className="text-xs font-mono text-muted-foreground py-8 text-center">No attacks recorded yet.</p>
                )}
                {attacks.map((attack, idx) => (
                  <div
                    key={attack.attackId ?? attack.id ?? idx}
                    className="p-4 bg-[#13151a]/30 border border-[#c5a880]/10 rounded-none hover:border-[#c5a880]/30 transition-all duration-300"
                  >
                    <div className="flex items-start justify-between mb-2">
                      <div>
                        <p className="font-serif text-xs uppercase tracking-wider text-[#e2e8f0]">{attack.destinationUrl || attack.targetUrl || "Unknown Target"}</p>
                        <p className="text-[10px] font-mono text-muted-foreground mt-0.5">{attack.sourceIp || "Unknown IP"}</p>
                      </div>
                      <div className="text-right">
                        <Badge className={getSeverityColor(String(attack.severity || "low"))}>{attack.severity || "unknown"}</Badge>
                        <p className="text-[9px] font-mono text-muted-foreground mt-1.5 flex items-center gap-1 justify-end">
                          <Clock className="w-2.5 h-2.5" />
                          {formatTimestamp(attack.startTime ?? attack.timestamp ?? attack.createdAt)}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Badge className="bg-[#1b1e24] text-muted-foreground border border-border rounded-none font-mono text-[8px] uppercase">{attack.type || "unknown"}</Badge>
                        <span className="text-xs font-mono text-[#c5a880]">
                          {attack.peakTraffic != null ? `${attack.peakTraffic} Gbps` : attack.traffic || "N/A"}
                        </span>
                      </div>
                      <Badge
                        className={
                          attack.status === "ongoing"
                            ? "border-[#e05a5a]/30 text-[#e05a5a] bg-[#e05a5a]/5 rounded-none font-mono text-[9px] uppercase px-1.5 py-0.5 animate-pulse"
                            : "border-[#8a9a86]/30 text-[#8a9a86] bg-[#8a9a86]/5 rounded-none font-mono text-[9px] uppercase px-1.5 py-0.5"
                        }
                      >
                        {attack.status || "unknown"}
                      </Badge>
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          {/* Metrics Summary */}
          <Card className="glass-card rounded-none">
            <CardHeader className="border-b border-[#c5a880]/10 pb-4">
              <CardTitle className="text-[#c5a880] font-serif text-sm tracking-wider uppercase flex items-center gap-2">
                <TrendingUp className="w-4 h-4" />
                Live Core Diagnostics
              </CardTitle>
            </CardHeader>
            <CardContent className="pt-6">
              <div className="space-y-4">
                <div className="p-3 bg-[#13151a]/30 border border-[#c5a880]/10 rounded-none">
                  <p className="text-[10px] font-mono text-muted-foreground uppercase">Ingress Peak Traffic</p>
                  <p className="text-xl font-bold font-serif text-[#c5a880] mt-0.5">{metrics.length > 0 ? `${peakTraffic.toFixed(1)} Gbps` : "No data"}</p>
                </div>
                <div className="p-3 bg-[#13151a]/30 border border-[#c5a880]/10 rounded-none">
                  <p className="text-[10px] font-mono text-muted-foreground uppercase">Latest Request Rate</p>
                  <p className="text-xl font-bold font-serif text-[#c5a880] mt-0.5">{metrics.length > 0 ? `${Math.round(latestRate).toLocaleString()} req/s` : "No data"}</p>
                </div>
                <div className="p-3 bg-[#13151a]/30 border border-[#c5a880]/10 rounded-none">
                  <p className="text-[10px] font-mono text-muted-foreground uppercase">Ongoing Incident Queue</p>
                  <p className="text-xl font-bold font-serif text-[#e05a5a] mt-0.5">{activeCount} Active</p>
                </div>
                <div className="p-3 bg-[#13151a]/30 border border-[#c5a880]/10 rounded-none">
                  <p className="text-[10px] font-mono text-muted-foreground uppercase">Resolved / Mitigated Share</p>
                  <p className="text-xl font-bold font-serif text-[#8a9a86] mt-0.5">{mitigationRatio}</p>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Real-Time Alerts Feed */}
        <Card className="glass-card rounded-none">
          <CardHeader className="border-b border-[#c5a880]/10 pb-4">
            <CardTitle className="text-[#c5a880] font-serif text-sm tracking-wider uppercase flex items-center gap-2">
              <Zap className="w-4 h-4 text-[#d9c06c]" />
              Threat Anomaly Stream
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-6">
            <div className="space-y-2 max-h-96 overflow-y-auto">
              {alerts.length === 0 && (
                <p className="text-xs font-mono text-muted-foreground py-6 text-center">No alerts recorded yet.</p>
              )}
              {alerts.map((alert, idx) => (
                <div
                  key={alert.alertId ?? alert.id ?? idx}
                  className="flex items-start gap-3 p-3 bg-[#13151a]/30 border border-[#c5a880]/10 rounded-none hover:border-[#c5a880]/30 transition-all duration-300"
                >
                  <div className={`mt-0.5 ${getSeverityColor(String(alert.severity || "low"))}`}>
                    {getTypeIcon(String(alert.type || ""))}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-mono text-[#e2e8f0]">{alert.message}</p>
                    <p className="text-[9px] font-mono text-muted-foreground mt-1 flex items-center gap-1">
                      <Clock className="w-2.5 h-2.5" />
                      {formatTimestamp(alert.createdAt ?? alert.timestamp)}
                    </p>
                  </div>
                  <Badge className={getSeverityColor(String(alert.severity || "low"))}>{alert.severity}</Badge>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        {/* Traffic Timeline */}
        <Card className="glass-card rounded-none">
          <CardHeader className="border-b border-[#c5a880]/10 pb-4">
            <CardTitle className="text-[#c5a880] font-serif text-sm tracking-wider uppercase">Recent Traffic Volume Timeline</CardTitle>
          </CardHeader>
          <CardContent className="pt-6">
            {metrics.length === 0 ? (
              <p className="text-xs font-mono text-muted-foreground py-8 text-center">No traffic metrics ingested yet.</p>
            ) : (
              <div className="flex items-end justify-between gap-3 h-40 pt-4 border-b border-[#c5a880]/10 pb-1">
                {metrics.map((metric, idx) => {
                  const vol = parseFloat(String(metric.trafficVolume ?? metric.traffic ?? 0)) || 0;
                  const pct = Math.max(4, Math.min(100, (vol / maxBar) * 100));
                  return (
                    <div key={metric.id ?? idx} className="flex-1 flex flex-col items-center gap-2 h-full justify-end">
                      <div
                        className="w-full bg-[#c5a880]/20 border-t-2 border-[#c5a880] transition-all hover:bg-[#c5a880]/35"
                        style={{ height: `${pct}%` }}
                        title={`${vol.toFixed(2)} Gbps`}
                      />
                      <p className="text-[9px] font-mono text-muted-foreground">{formatTimestamp(metric.timestamp)}</p>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </DashboardLayout>
  );
}
