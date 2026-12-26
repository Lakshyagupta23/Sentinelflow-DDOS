import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { Badge } from "@/components/ui/badge";
import { AlertCircle, Plus, Play, Trash2, BookOpen, Pencil } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import DashboardLayout from "@/components/DashboardLayout";

type TriggerType = "attack_detected" | "alert_triggered" | "threat_detected" | "manual";
type ActionType = "notification" | "mitigation" | "webhook" | "slack" | "pagerduty" | "splunk" | "jira" | "servicenow";

const ACTION_TYPES: Array<{ value: ActionType; label: string }> = [
  { value: "notification", label: "Send In-App Notification" },
  { value: "mitigation", label: "Create Mitigation Rule" },
  { value: "webhook", label: "Trigger Webhook" },
  { value: "slack", label: "Send Slack Alert" },
  { value: "jira", label: "Create Jira Incident" },
  { value: "pagerduty", label: "Create PagerDuty Incident" },
  { value: "servicenow", label: "Create ServiceNow Incident" },
  { value: "splunk", label: "Send to Splunk" },
];

const TRIGGER_TYPES: Array<{ value: TriggerType; label: string }> = [
  { value: "attack_detected", label: "Attack Detected" },
  { value: "alert_triggered", label: "Alert Triggered" },
  { value: "threat_detected", label: "Threat Detected" },
  { value: "manual", label: "Manual Execution" },
];

export function PlaybookBuilder() {
  const { user } = useAuth();
  const organizationId = user?.organizationId ?? 1;
  const [showDialog, setShowDialog] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [playbookName, setPlaybookName] = useState("");
  const [playbookDescription, setPlaybookDescription] = useState("");
  const [isActive, setIsActive] = useState(true);
  const [triggerType, setTriggerType] = useState<TriggerType>("attack_detected");
  const [selectedActions, setSelectedActions] = useState<ActionType[]>(["notification"]);

  const { data: playbooks, isLoading, refetch } = trpc.playbooks.list.useQuery(
    { organizationId },
    { enabled: Boolean(user) && organizationId > 0 }
  );

  const resetForm = () => {
    setEditingId(null);
    setPlaybookName("");
    setPlaybookDescription("");
    setIsActive(true);
    setTriggerType("attack_detected");
    setSelectedActions(["notification"]);
  };

  const createMutation = trpc.playbooksAutomation.create.useMutation({
    onSuccess: (created) => {
      void refetch();
      setShowDialog(false);
      resetForm();
      toast.success(`Playbook "${created.name}" saved with automation trigger`);
    },
    onError: (err) => toast.error(err.message || "Failed to create playbook"),
  });

  const updateMutation = trpc.playbooksAutomation.update.useMutation({
    onSuccess: (updated) => {
      void refetch();
      setShowDialog(false);
      resetForm();
      toast.success(`Playbook "${updated?.name ?? ""}" updated`);
    },
    onError: (err) => toast.error(err.message || "Failed to update playbook"),
  });

  const deleteMutation = trpc.playbooksAutomation.delete.useMutation({
    onSuccess: () => {
      void refetch();
      toast.success("Playbook deleted");
    },
    onError: (err) => toast.error(err.message || "Failed to delete playbook"),
  });

  const executeMutation = trpc.playbooksAutomation.execute.useMutation({
    onSuccess: (res) => {
      const summary = res.executionLog.map((l) => `${l.type}: ${l.status}`).join(" | ");
      toast.success(`Executed (${res.status})${summary ? `: ${summary}` : ""}`);
    },
    onError: (err) => toast.error(err.message || "Failed to execute playbook"),
  });

  const openEdit = (pb: any) => {
    setEditingId(pb.playbookId);
    setPlaybookName(pb.name || "");
    setPlaybookDescription(pb.description || "");
    setIsActive(Boolean(pb.isActive));
    const steps = Array.isArray(pb.steps) ? pb.steps : [];
    const parsedActions = steps
      .map((s: any) => s?.type || s?.action)
      .filter((a: any): a is ActionType => ACTION_TYPES.some((t) => t.value === a));
    setSelectedActions(parsedActions.length > 0 ? Array.from(new Set(parsedActions)) : ["notification"]);
    setShowDialog(true);
  };

  const handleSave = async () => {
    if (!playbookName.trim()) {
      toast.error("Playbook name is required");
      return;
    }

    const actions = selectedActions.map((action, idx) => ({
      id: `${action}_${idx + 1}`,
      type: action,
      config: { message: `${action} action triggered by ${playbookName.trim()}` },
    }));

    if (editingId) {
      await updateMutation.mutateAsync({
        playbookId: editingId,
        name: playbookName.trim(),
        description: playbookDescription.trim() || undefined,
        isActive,
        trigger: { type: triggerType },
        actions,
      });
    } else {
      await createMutation.mutateAsync({
        organizationId,
        name: playbookName.trim(),
        description: playbookDescription.trim() || undefined,
        trigger: { type: triggerType },
        actions,
      });
    }
  };

  const handleExecute = async (playbookId: string) => {
    await executeMutation.mutateAsync({
      playbookId,
      triggeredBy: "manual",
      eventData: {
        severity: "high",
        timestamp: new Date().toISOString(),
      },
    });
  };

  return (
    <DashboardLayout>
      <div className="space-y-8">
        <div className="animate-fade-in-up border-l-2 border-[#c5a880] pl-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <h1 className="text-3xl font-serif text-[#c5a880] uppercase tracking-wider mb-1">Playbook Builder</h1>
              <p className="text-xs text-muted-foreground font-mono">Create, edit, execute, and delete automated response playbooks</p>
            </div>
            <Dialog
              open={showDialog}
              onOpenChange={(open) => {
                setShowDialog(open);
                if (!open) resetForm();
              }}
            >
              <DialogTrigger asChild>
                <Button className="bg-[#c5a880] text-[#0d0e12] hover:bg-[#b09670] font-mono text-xs uppercase tracking-wider rounded-none px-5 h-10">
                  <Plus className="w-4 h-4 mr-1.5" />
                  Create Playbook
                </Button>
              </DialogTrigger>
              <DialogContent className="bg-[#13151a] border-[#c5a880]/20 rounded-none max-w-md">
                <DialogHeader className="border-b border-[#c5a880]/10 pb-4">
                  <DialogTitle className="font-serif text-[#c5a880] uppercase tracking-wider text-sm">
                    {editingId ? "Edit Playbook Blueprint" : "Create Playbook Blueprint"}
                  </DialogTitle>
                  <DialogDescription className="text-[10px] font-mono text-muted-foreground uppercase mt-1">
                    Define triggers and live actions persisted in MySQL/TiDB
                  </DialogDescription>
                </DialogHeader>
                <div className="space-y-4 pt-4">
                  <div>
                    <Label className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider mb-1">Playbook Name</Label>
                    <Input
                      placeholder="e.g., DDoS Volumetric Response"
                      value={playbookName}
                      onChange={(e) => setPlaybookName(e.target.value)}
                      className="rounded-none bg-[#13151a]/20 border-[#c5a880]/15 font-mono text-xs"
                    />
                  </div>
                  <div>
                    <Label className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider mb-1">Description (Optional)</Label>
                    <Input
                      placeholder="When and how this playbook should respond"
                      value={playbookDescription}
                      onChange={(e) => setPlaybookDescription(e.target.value)}
                      className="rounded-none bg-[#13151a]/20 border-[#c5a880]/15 font-mono text-xs"
                    />
                  </div>
                  <div>
                    <Label className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider mb-1">Trigger Event</Label>
                    <Select value={triggerType} onValueChange={(v) => setTriggerType(v as TriggerType)}>
                      <SelectTrigger className="rounded-none bg-[#13151a]/20 border-[#c5a880]/15 text-xs font-mono">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className="rounded-none bg-[#13151a] border-[#c5a880]/15 font-mono text-xs">
                        {TRIGGER_TYPES.map((t) => (
                          <SelectItem key={t.value} value={t.value}>
                            {t.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  {editingId && (
                    <div className="flex items-center justify-between border border-[#c5a880]/15 p-2.5">
                      <Label className="text-[10px] font-mono uppercase">Active</Label>
                      <Switch checked={isActive} onCheckedChange={setIsActive} className="data-[state=checked]:bg-[#c5a880]" />
                    </div>
                  )}
                  <div>
                    <Label className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider mb-2 block">Response Actions</Label>
                    <div className="space-y-2 max-h-44 overflow-y-auto border border-[#c5a880]/10 p-2.5 bg-[#13151a]/30">
                      {ACTION_TYPES.map((action) => (
                        <div key={action.value} className="flex items-center gap-2 font-mono text-xs">
                          <input
                            type="checkbox"
                            id={action.value}
                            checked={selectedActions.includes(action.value)}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedActions([...selectedActions, action.value]);
                              } else {
                                setSelectedActions(selectedActions.filter((a) => a !== action.value));
                              }
                            }}
                            className="w-4 h-4 accent-[#c5a880]"
                          />
                          <label htmlFor={action.value} className="cursor-pointer text-muted-foreground hover:text-[#e2e8f0]">
                            {action.label}
                          </label>
                        </div>
                      ))}
                    </div>
                  </div>
                  <Button
                    onClick={handleSave}
                    disabled={createMutation.isPending || updateMutation.isPending}
                    className="w-full bg-[#c5a880] text-[#0d0e12] hover:bg-[#b09670] font-mono text-xs uppercase tracking-wider rounded-none mt-2"
                  >
                    {createMutation.isPending || updateMutation.isPending ? <Spinner /> : editingId ? "Save Changes" : "Create Playbook"}
                  </Button>
                </div>
              </DialogContent>
            </Dialog>
          </div>
        </div>

        {isLoading ? (
          <div className="flex items-center justify-center py-8">
            <Spinner />
          </div>
        ) : !playbooks || playbooks.length === 0 ? (
          <Card className="glass-card rounded-none border-[#c5a880]/15">
            <CardContent className="pt-6">
              <div className="flex items-center gap-2 text-muted-foreground font-mono text-xs">
                <AlertCircle className="w-4 h-4 text-[#c5a880]" />
                <p>No playbooks created yet. Create one to automate response.</p>
              </div>
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-4">
            {playbooks.map((playbook) => {
              const steps = Array.isArray(playbook.steps) ? (playbook.steps as Array<any>) : [];
              return (
                <Card key={playbook.playbookId} className="glass-card rounded-none border-[#c5a880]/15">
                  <CardHeader className="border-b border-[#c5a880]/10 pb-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex-1">
                        <CardTitle className="text-sm font-serif uppercase tracking-wider text-[#c5a880] flex items-center gap-2">
                          <BookOpen className="w-4 h-4" />
                          {playbook.name}
                        </CardTitle>
                        <CardDescription className="text-[10px] font-mono text-muted-foreground mt-1">
                          Key: {playbook.playbookId} | Steps: {steps.length}
                        </CardDescription>
                      </div>
                      <Badge className="border-[#c5a880]/30 text-[#c5a880] bg-[#c5a880]/5 rounded-none font-mono text-[8px] uppercase">
                        {playbook.isActive ? "Active" : "Inactive"}
                      </Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="pt-4 font-mono text-xs">
                    <div className="space-y-3">
                      {playbook.description && <p className="text-[#e2e8f0]">{playbook.description}</p>}
                      {steps.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {steps.map((s, i) => (
                            <Badge key={i} variant="outline" className="rounded-none text-[9px] uppercase border-[#c5a880]/25 text-muted-foreground">
                              {s.type || s.action}
                            </Badge>
                          ))}
                        </div>
                      )}
                      <div className="flex gap-2 pt-2 flex-wrap">
                        <Button
                          size="sm"
                          onClick={() => handleExecute(playbook.playbookId)}
                          disabled={executeMutation.isPending}
                          className="border border-[#c5a880]/35 bg-transparent hover:bg-[#c5a880]/5 text-[#c5a880] rounded-none font-mono text-[9px] uppercase h-8 px-4"
                        >
                          <Play className="w-3 h-3 mr-1" />
                          Test Execute
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => openEdit(playbook)}
                          className="border-[#c5a880]/25 bg-transparent hover:bg-[#c5a880]/5 rounded-none font-mono text-[9px] uppercase h-8 px-4"
                        >
                          <Pencil className="w-3 h-3 mr-1" />
                          Edit
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={deleteMutation.isPending}
                          onClick={() => deleteMutation.mutate({ playbookId: playbook.playbookId })}
                          className="text-[#e05a5a] hover:bg-[#e05a5a]/10 rounded-none font-mono text-[9px] uppercase h-8 px-3"
                        >
                          <Trash2 className="w-3 h-3 mr-1" />
                          Delete
                        </Button>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
