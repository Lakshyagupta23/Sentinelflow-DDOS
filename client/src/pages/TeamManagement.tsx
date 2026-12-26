import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { Badge } from "@/components/ui/badge";
import { AlertCircle, Users, Plus, Trash2, UserPlus } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import DashboardLayout from "@/components/DashboardLayout";

export function TeamManagement() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const organizationId = user?.organizationId ?? 1;
  const [showDialog, setShowDialog] = useState(false);
  const [teamName, setTeamName] = useState("");
  const [teamDescription, setTeamDescription] = useState("");
  const [activeTeamId, setActiveTeamId] = useState<string | null>(null);
  const [memberUserId, setMemberUserId] = useState("");
  const [memberRole, setMemberRole] = useState<"member" | "lead" | "admin">("member");

  const { data: teams, isLoading, refetch } = trpc.teams.list.useQuery(
    { organizationId },
    { enabled: Boolean(user) && organizationId > 0 }
  );

  const membersQuery = trpc.teams.listMembers.useQuery(
    { teamId: activeTeamId ?? "" },
    { enabled: Boolean(activeTeamId) }
  );

  const createMutation = trpc.teams.create.useMutation({
    onSuccess: (created) => {
      void refetch();
      setShowDialog(false);
      setTeamName("");
      setTeamDescription("");
      toast.success(`Team "${created.name}" created`);
    },
    onError: (err) => toast.error(err.message || "Failed to create team"),
  });

  const deleteTeamMutation = trpc.teams.delete.useMutation({
    onSuccess: () => {
      void refetch();
      if (activeTeamId) setActiveTeamId(null);
      toast.success("Team deleted");
    },
    onError: (err) => toast.error(err.message || "Failed to delete team"),
  });

  const addMemberMutation = trpc.teams.addMember.useMutation({
    onSuccess: () => {
      void membersQuery.refetch();
      setMemberUserId("");
      toast.success("Member added to team");
    },
    onError: (err) => toast.error(err.message || "Failed to add member"),
  });

  const removeMemberMutation = trpc.teams.removeMember.useMutation({
    onSuccess: () => {
      void membersQuery.refetch();
      toast.success("Member removed from team");
    },
    onError: (err) => toast.error(err.message || "Failed to remove member"),
  });

  const handleCreate = async () => {
    if (!teamName.trim()) {
      toast.error("Team name is required");
      return;
    }

    await createMutation.mutateAsync({
      organizationId,
      name: teamName.trim(),
      description: teamDescription.trim() || undefined,
      permissions: ["view_attacks", "manage_alerts", "execute_playbooks"],
    });
  };

  return (
    <DashboardLayout>
      <div className="space-y-8">
        <div className="animate-fade-in-up border-l-2 border-[#c5a880] pl-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <h1 className="text-3xl font-serif text-[#c5a880] uppercase tracking-wider mb-1">Team Roster</h1>
              <p className="text-xs text-muted-foreground font-mono">Manage operational security groups, descriptions, and member rosters</p>
            </div>
            {isAdmin && (
              <Dialog open={showDialog} onOpenChange={setShowDialog}>
                <DialogTrigger asChild>
                  <Button className="bg-[#c5a880] text-[#0d0e12] hover:bg-[#b09670] font-mono text-xs uppercase tracking-wider rounded-none px-5 h-10">
                    <Plus className="w-4 h-4 mr-1.5" />
                    Create Team
                  </Button>
                </DialogTrigger>
                <DialogContent className="bg-[#13151a] border-[#c5a880]/20 rounded-none max-w-md">
                  <DialogHeader className="border-b border-[#c5a880]/10 pb-4">
                    <DialogTitle className="font-serif text-[#c5a880] uppercase tracking-wider text-sm">Create Tactical Team</DialogTitle>
                    <DialogDescription className="text-[10px] font-mono text-muted-foreground uppercase mt-1">
                      Persisted in teams &amp; team_members tables
                    </DialogDescription>
                  </DialogHeader>
                  <div className="space-y-4 pt-4">
                    <div>
                      <Label className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider mb-1">Team Designation</Label>
                      <Input
                        placeholder="e.g., Security Operations Center"
                        value={teamName}
                        onChange={(e) => setTeamName(e.target.value)}
                        className="rounded-none bg-[#13151a]/20 border-[#c5a880]/15 font-mono text-xs"
                      />
                    </div>
                    <div>
                      <Label className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider mb-1">Scope Description</Label>
                      <Input
                        placeholder="Tactical operations scope"
                        value={teamDescription}
                        onChange={(e) => setTeamDescription(e.target.value)}
                        className="rounded-none bg-[#13151a]/20 border-[#c5a880]/15 font-mono text-xs"
                      />
                    </div>
                    <Button onClick={handleCreate} disabled={createMutation.isPending} className="w-full bg-[#c5a880] text-[#0d0e12] hover:bg-[#b09670] font-mono text-xs uppercase tracking-wider rounded-none mt-2">
                      {createMutation.isPending ? <Spinner /> : "Create Team"}
                    </Button>
                  </div>
                </DialogContent>
              </Dialog>
            )}
          </div>
        </div>

        {isLoading ? (
          <div className="flex items-center justify-center py-8">
            <Spinner />
          </div>
        ) : !teams || teams.length === 0 ? (
          <Card className="glass-card rounded-none border-[#c5a880]/15">
            <CardContent className="pt-6">
              <div className="flex items-center gap-2 text-muted-foreground font-mono text-xs">
                <AlertCircle className="w-4 h-4 text-[#c5a880]" />
                <p>No operational teams registered. Create a team to delegate access.</p>
              </div>
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-4">
            {teams.map((team) => (
              <Card key={team.teamId} className="glass-card rounded-none border-[#c5a880]/15">
                <CardHeader className="border-b border-[#c5a880]/10 pb-3">
                  <div className="flex items-start justify-between">
                    <div className="flex-1">
                      <CardTitle className="text-sm font-serif uppercase tracking-wider text-[#c5a880] flex items-center gap-2">
                        <Users className="w-4 h-4" />
                        {team.name}
                      </CardTitle>
                      <CardDescription className="text-[10px] font-mono text-muted-foreground mt-1">
                        Team ID: {team.teamId}
                      </CardDescription>
                    </div>
                    {isAdmin && (
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`Delete team ${team.name}`}
                        disabled={deleteTeamMutation.isPending}
                        onClick={() => deleteTeamMutation.mutate({ teamId: team.teamId })}
                        className="text-[#e05a5a] hover:bg-[#e05a5a]/10 rounded-none"
                      >
                        <Trash2 className="w-4 h-4" />
                      </Button>
                    )}
                  </div>
                </CardHeader>
                <CardContent className="pt-4 font-mono text-xs text-[#e2e8f0]">
                  <div className="space-y-4">
                    {team.description && (
                      <div>
                        <p className="text-[10px] text-muted-foreground uppercase">Scope Description</p>
                        <p className="text-[#e2e8f0] mt-0.5">{team.description}</p>
                      </div>
                    )}
                    <div>
                      <p className="text-[10px] text-muted-foreground uppercase mb-2">Assigned Permissions</p>
                      <div className="flex gap-2 flex-wrap">
                        {team.permissions.map((perm) => (
                          <Badge key={perm} className="border-[#c5a880]/30 text-[#c5a880] bg-[#c5a880]/5 rounded-none font-mono text-[8px] uppercase">
                            {perm}
                          </Badge>
                        ))}
                      </div>
                    </div>
                    <div className="flex gap-2 pt-2 border-t border-[#c5a880]/10">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setActiveTeamId(activeTeamId === team.teamId ? null : team.teamId)}
                        className="border-[#c5a880]/35 bg-transparent hover:bg-[#c5a880]/5 text-[#c5a880] rounded-none font-mono text-[9px] uppercase h-8 px-4"
                      >
                        <UserPlus className="w-3 h-3 mr-1.5" />
                        {activeTeamId === team.teamId ? "Close Members" : "Manage Members"}
                      </Button>
                    </div>

                    {activeTeamId === team.teamId && (
                      <div className="border border-[#c5a880]/15 bg-[#0d0e12]/60 p-4 space-y-3">
                        <p className="text-[10px] uppercase text-[#c5a880]">Team Members</p>
                        {membersQuery.isLoading ? (
                          <Spinner />
                        ) : (membersQuery.data ?? []).length === 0 ? (
                          <p className="text-[11px] text-muted-foreground">No members assigned yet.</p>
                        ) : (
                          <div className="space-y-2">
                            {(membersQuery.data ?? []).map((m) => (
                              <div key={m.id} className="flex items-center justify-between border border-[#c5a880]/10 px-3 py-2">
                                <span>
                                  User #{m.userId} <Badge variant="outline" className="ml-2 rounded-none text-[8px] uppercase">{m.role}</Badge>
                                </span>
                                {isAdmin && (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    className="h-7 px-2 text-[#e05a5a] hover:bg-[#e05a5a]/10 rounded-none"
                                    onClick={() => removeMemberMutation.mutate({ teamId: team.teamId, userId: m.userId })}
                                  >
                                    Remove
                                  </Button>
                                )}
                              </div>
                            ))}
                          </div>
                        )}

                        {isAdmin && (
                          <div className="flex gap-2 pt-2 border-t border-[#c5a880]/10 flex-wrap">
                            <Input
                              type="number"
                              placeholder="User numeric ID (from /users)"
                              value={memberUserId}
                              onChange={(e) => setMemberUserId(e.target.value)}
                              className="rounded-none h-8 text-xs flex-1 min-w-[160px]"
                            />
                            <Select value={memberRole} onValueChange={(v) => setMemberRole(v as typeof memberRole)}>
                              <SelectTrigger className="w-28 h-8 rounded-none text-xs">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent className="rounded-none">
                                <SelectItem value="member">member</SelectItem>
                                <SelectItem value="lead">lead</SelectItem>
                                <SelectItem value="admin">admin</SelectItem>
                              </SelectContent>
                            </Select>
                            <Button
                              size="sm"
                              disabled={!memberUserId || addMemberMutation.isPending}
                              onClick={() =>
                                addMemberMutation.mutate({
                                  teamId: team.teamId,
                                  userId: Number(memberUserId),
                                  role: memberRole,
                                })
                              }
                              className="rounded-none h-8 bg-[#c5a880] text-[#0d0e12] font-mono text-[10px] uppercase"
                            >
                              Add Member
                            </Button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
