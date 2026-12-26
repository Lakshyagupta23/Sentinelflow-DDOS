import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Play, Plus, History, CheckCircle, AlertCircle, Clock } from "lucide-react";
import { toast } from "sonner";
import DashboardLayout from "@/components/DashboardLayout";

const STARTER_BLUEPRINTS = [
  {
    name: "Volumetric Attack Response",
    attackType: "volumetric" as const,
    description: "Creates DB rate-limit rule, dispatches notification, and triggers configured Slack/PagerDuty/Jira/ServiceNow.",
    steps: [
      { action: "enable_rate_limiting", description: "Create global rate-limit mitigation rule", parameters: { threshold: 1000, duration: 3600 } },
      { action: "notify_team", description: "Save database notification for SOC operator" },
      { action: "slack", description: "Send alert to Slack if configured" },
      { action: "pagerduty", description: "Create PagerDuty incident if configured" },
    ],
  },
  {
    name: "Protocol Attack Escalation",
    attackType: "protocol" as const,
    description: "Logs IP block policy in DB and opens Jira / ServiceNow tickets when configured.",
    steps: [
      { action: "block_suspicious_ips", description: "Insert IP block rule in mitigation_rules" },
      { action: "jira", description: "Create Jira REST v3 issue if configured" },
      { action: "servicenow", description: "Create ServiceNow incident if configured" },
    ],
  },
];

export default function PlaybooksManagement() {
  const { user } = useAuth();
  const orgId = user?.organizationId ?? 1;
  const utils = trpc.useUtils();
  const [selectedPbId, setSelectedPbId] = useState<number | null>(null);

  const listQuery = trpc.playbooks.list.useQuery(
    { organizationId: orgId },
    { enabled: Boolean(user) }
  );

  const historyQuery = trpc.playbooks.history.useQuery(
    { playbookId: selectedPbId ?? 0, limit: 20 },
    { enabled: selectedPbId !== null }
  );

  const createMut = trpc.playbooks.create.useMutation({
    onSuccess: (pb) => {
      void utils.playbooks.list.invalidate();
      toast.success(`Saved playbook "${pb.name}" to database`);
    },
    onError: (err) => toast.error(err.message),
  });

  const executeMut = trpc.playbooks.execute.useMutation({
    onSuccess: (res) => {
      void utils.playbooks.history.invalidate();
      const summary = res.steps.map((s) => `${s.step}: ${s.status}`).join(" | ");
      toast.success(`Executed (${res.status}): ${summary}`);
    },
    onError: (err) => toast.error(err.message),
  });

  const savedPlaybooks = listQuery.data ?? [];

  const getStatusIcon = (status: string) => {
    if (status === "completed" || status === "success") return <CheckCircle className="w-4 h-4 text-[#8a9a86]" />;
    if (status === "failed") return <AlertCircle className="w-4 h-4 text-[#e05a5a]" />;
    return <Clock className="w-4 h-4 text-[#d9c06c]" />;
  };

  return (
    <DashboardLayout>
      <div className="space-y-8">
        <div className="border-l-2 border-[#c5a880] pl-4">
          <h1 className="text-3xl font-serif text-[#c5a880] uppercase tracking-wider mb-1">Response Playbooks</h1>
          <p className="text-xs text-muted-foreground font-mono">
            Database-backed playbooks &amp; real execution history for organization #{orgId}. Unconfigured external steps report skipped honestly.
          </p>
        </div>

        <div className="space-y-3">
          <h2 className="text-sm font-mono uppercase tracking-wider text-[#c5a880]">Saved Playbooks ({savedPlaybooks.length})</h2>
          {listQuery.isLoading ? (
            <Card className="rounded-none border-[#c5a880]/15 bg-[#13151a]/30 p-6 font-mono text-xs text-muted-foreground">
              Loading playbooks from database...
            </Card>
          ) : savedPlaybooks.length === 0 ? (
            <Card className="rounded-none border-[#c5a880]/15 bg-[#13151a]/30 p-6 font-mono text-xs text-muted-foreground">
              No saved playbooks yet. Load a starter blueprint below (saves directly to MySQL) or use Playbook Builder.
            </Card>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {savedPlaybooks.map((pb) => {
                const steps = Array.isArray(pb.steps) ? (pb.steps as Array<{ action: string; description: string }>) : [];
                return (
                  <Card key={pb.playbookId} className="rounded-none border-[#c5a880]/20 bg-[#13151a]/40">
                    <CardHeader>
                      <div className="flex items-start justify-between gap-2">
                        <CardTitle className="font-serif text-[#c5a880] text-lg">{pb.name}</CardTitle>
                        <Badge variant="outline" className="rounded-none font-mono text-[9px] uppercase border-[#c5a880]/30 text-[#c5a880]">
                          {pb.attackType}
                        </Badge>
                      </div>
                      <CardDescription className="text-xs">{pb.description || "No description"}</CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-3">
                      <ul className="space-y-1 text-xs font-mono text-muted-foreground">
                        {steps.map((s, idx) => (
                          <li key={idx}>• [{s.action}] {s.description}</li>
                        ))}
                      </ul>
                      <div className="flex gap-2 pt-2">
                        <Button
                          size="sm"
                          className="bg-[#c5a880] text-[#0d0e12] rounded-none font-mono text-[10px] uppercase"
                          disabled={executeMut.isPending}
                          onClick={() => {
                            setSelectedPbId(pb.id);
                            executeMut.mutate({ playbookId: pb.id });
                          }}
                        >
                          <Play className="w-3.5 h-3.5 mr-1" /> Execute
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="rounded-none font-mono text-[10px] uppercase border-[#c5a880]/30"
                          onClick={() => setSelectedPbId(pb.id)}
                        >
                          <History className="w-3.5 h-3.5 mr-1" /> History
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </div>

        <div className="space-y-3">
          <h2 className="text-sm font-mono uppercase tracking-wider text-muted-foreground">Starter Blueprints (Click to Save to DB)</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {STARTER_BLUEPRINTS.map((bp) => (
              <Card key={bp.name} className="rounded-none border-[#c5a880]/15 bg-[#13151a]/20">
                <CardHeader className="pb-2">
                  <CardTitle className="text-base font-serif">{bp.name}</CardTitle>
                  <CardDescription className="text-xs">{bp.description}</CardDescription>
                </CardHeader>
                <CardContent>
                  <Button
                    size="sm"
                    variant="outline"
                    className="rounded-none font-mono text-[10px] uppercase border-[#c5a880]/30 text-[#c5a880]"
                    disabled={createMut.isPending}
                    onClick={() => createMut.mutate({ organizationId: orgId, ...bp })}
                  >
                    <Plus className="w-3.5 h-3.5 mr-1" /> Save to Organization
                  </Button>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>

        {selectedPbId !== null && (
          <div className="space-y-3">
            <h2 className="text-sm font-mono uppercase tracking-wider text-[#c5a880]">
              Execution History (Playbook #{selectedPbId})
            </h2>
            {(historyQuery.data ?? []).length === 0 ? (
              <Card className="rounded-none border-[#c5a880]/15 bg-[#13151a]/25 p-5 font-mono text-xs text-muted-foreground">
                No executions recorded in playbook_executions yet.
              </Card>
            ) : (
              <div className="space-y-2">
                {(historyQuery.data ?? []).map((ex) => {
                  const res = (ex.result || {}) as { steps?: Array<{ step: string; status: string; detail: string }>; executionLog?: Array<{ actionId: string; status: string; message: string }> };
                  const items = res.steps || res.executionLog?.map((l) => ({ step: l.actionId, status: l.status, detail: l.message })) || [];
                  return (
                    <Card key={ex.executionId} className="rounded-none border-[#c5a880]/15 bg-[#13151a]/30 p-4">
                      <div className="flex items-center justify-between text-xs font-mono">
                        <div className="flex items-center gap-2">
                          {getStatusIcon(ex.status)}
                          <span className="text-[#c5a880]">{ex.executionId}</span>
                          <Badge variant="outline" className="rounded-none text-[9px] uppercase">{ex.status}</Badge>
                        </div>
                        <span className="text-muted-foreground">{new Date(ex.createdAt).toLocaleString()}</span>
                      </div>
                      {items.length > 0 && (
                        <ul className="mt-2 space-y-1 text-[11px] font-mono text-muted-foreground">
                          {items.map((it, i) => (
                            <li key={i}>[{it.status.toUpperCase()}] {it.step}: {it.detail}</li>
                          ))}
                        </ul>
                      )}
                    </Card>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
