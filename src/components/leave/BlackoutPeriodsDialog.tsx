/**
 * Períodos bloqueados para folga (ex.: recesso de final de ano).
 * Apenas Admin cadastra/remove. Lista automaticamente as folgas que caem no período.
 */
import { useState } from 'react';
import { supabase } from '@/integrations/supabase/untyped-client';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { toast } from 'sonner';
import { Lock, Trash2, AlertTriangle, MapPin, CheckCircle2, RotateCcw } from 'lucide-react';
import { cn } from '@/lib/utils';
import { BlackoutPeriod, BlackoutLeaveReq, findBlackout } from '@/lib/leave-blackouts';

const fmt = (d: string) => new Date(d + 'T12:00:00').toLocaleDateString('pt-BR');
const fmtShort = (d: string) =>
  new Date(d + 'T12:00:00').toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });

interface Props<T extends BlackoutLeaveReq> {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  teamId: string | undefined;
  periods: BlackoutPeriod[];
  requests: T[];
  getEmployeeName: (id: string) => string;
  getEmployeeUnit: (id: string) => string;
  onChanged: () => void;
  onReject: (id: string) => Promise<void> | void;
  onCancelApproved: (req: T, reason: string) => void;
  busyId: string | null;
}

export default function BlackoutPeriodsDialog<T extends BlackoutLeaveReq>({
  open,
  onOpenChange,
  teamId,
  periods,
  requests,
  getEmployeeName,
  getEmployeeUnit,
  onChanged,
  onReject,
  onCancelApproved,
  busyId,
}: Props<T>) {
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [reason, setReason] = useState('Recesso de Final de Ano');
  const [saving, setSaving] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const handleAdd = async () => {
    if (!teamId) return;
    if (!start || !end || !reason.trim()) {
      toast.error('Preencha data início, data fim e motivo.');
      return;
    }
    if (end < start) {
      toast.error('A data final deve ser igual ou posterior à data inicial.');
      return;
    }
    setSaving(true);
    const { error } = await supabase.from('leave_blackout_periods').insert({
      team_id: teamId,
      start_date: start,
      end_date: end,
      reason: reason.trim(),
    });
    setSaving(false);
    if (error) {
      toast.error(error.message || 'Erro ao bloquear período.');
      return;
    }
    toast.success('Período bloqueado com sucesso!');
    setStart('');
    setEnd('');
    onChanged();
  };

  const handleToggle = async (p: BlackoutPeriod) => {
    const { error } = await supabase
      .from('leave_blackout_periods')
      .update({ active: !p.active })
      .eq('id', p.id);
    if (error) {
      toast.error(error.message || 'Erro ao atualizar período.');
      return;
    }
    toast.success(p.active ? 'Bloqueio desativado.' : 'Bloqueio ativado.');
    onChanged();
  };

  const handleDelete = async (p: BlackoutPeriod) => {
    setDeletingId(p.id);
    const { error } = await supabase.from('leave_blackout_periods').delete().eq('id', p.id);
    setDeletingId(null);
    if (error) {
      toast.error(error.message || 'Erro ao remover período.');
      return;
    }
    setConfirmDeleteId(null);
    toast.success('Bloqueio removido.');
    onChanged();
  };

  // Folgas pendentes/aprovadas que caem em algum período ativo
  const conflicts = requests
    .filter((r) => r.status === 'pending' || r.status === 'approved')
    .map((r) => {
      const hit = (r.leave_dates ?? []).filter((d) => findBlackout(periods, d));
      return hit.length ? { req: r, dates: hit, period: findBlackout(periods, hit[0])! } : null;
    })
    .filter(Boolean) as { req: T; dates: string[]; period: BlackoutPeriod }[];

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => {
      if (!nextOpen) setConfirmDeleteId(null);
      onOpenChange(nextOpen);
    }}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader className="pb-3 border-b border-border text-left">
          <DialogTitle className="text-base font-semibold flex items-center gap-2 text-foreground">
            <Lock size={18} className="text-rose-600 dark:text-rose-400" /> Bloquear Datas
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground mt-0.5">
            Nenhuma folga poderá ser solicitada ou aprovada dentro dos períodos ativos.
          </DialogDescription>
        </DialogHeader>

        {/* Novo bloqueio */}
        <div className="rounded-xl bg-muted/40 border border-border/60 p-3.5 space-y-3">
          <div className="grid grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <Label className="field-label" htmlFor="blackout-start">Data início</Label>
              <Input
                id="blackout-start"
                type="date"
                value={start}
                onChange={(e) => setStart(e.target.value)}
                className="bg-card"
              />
            </div>
            <div className="space-y-1">
              <Label className="field-label" htmlFor="blackout-end">Data fim</Label>
              <Input
                id="blackout-end"
                type="date"
                value={end}
                min={start || undefined}
                onChange={(e) => setEnd(e.target.value)}
                className="bg-card"
              />
            </div>
          </div>
          <div className="space-y-1">
            <Label className="field-label" htmlFor="blackout-reason">Motivo</Label>
            <Input
              id="blackout-reason"
              value={reason}
              maxLength={80}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Ex: Recesso de Final de Ano"
              className="bg-card"
            />
          </div>
          <Button className="w-full gap-2" onClick={handleAdd} disabled={saving}>
            <Lock size={14} /> {saving ? 'Salvando...' : 'Bloquear período'}
          </Button>
        </div>

        {/* Períodos cadastrados */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <p className="field-label">Períodos cadastrados</p>
            <Badge variant="secondary" className="text-[11px] font-medium">
              {periods.length}
            </Badge>
          </div>

          {periods.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border bg-card p-4 text-center text-xs text-muted-foreground">
              Nenhum período bloqueado cadastrado.
            </div>
          ) : (
            <div className="space-y-2">
              {periods.map((p) => {
                const isConfirming = confirmDeleteId === p.id;
                const isDeleting = deletingId === p.id;

                return (
                  <div
                    key={p.id}
                    className={cn(
                      'rounded-xl border p-3 transition-colors space-y-2',
                      p.active
                        ? 'bg-rose-500/5 border-rose-500/30'
                        : 'bg-card border-border opacity-70'
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="text-sm font-semibold truncate text-foreground">{p.reason}</p>
                          <Badge
                            variant="outline"
                            className={cn(
                              'text-[10px] font-semibold shadow-none',
                              p.active
                                ? 'bg-rose-500/10 text-rose-700 border-rose-500/20 dark:text-rose-300'
                                : 'bg-muted text-muted-foreground border-border'
                            )}
                          >
                            {p.active ? 'Ativo' : 'Inativo'}
                          </Badge>
                        </div>
                        <p className="text-xs text-muted-foreground mt-0.5">
                          {fmt(p.start_date)} a {fmt(p.end_date)}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <Switch
                          checked={p.active}
                          onCheckedChange={() => handleToggle(p)}
                          aria-label={`Alternar status de ${p.reason}`}
                        />
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-8 w-8 text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                          onClick={() => setConfirmDeleteId(isConfirming ? null : p.id)}
                          aria-label={`Excluir bloqueio ${p.reason}`}
                          title="Excluir período"
                        >
                          <Trash2 size={14} />
                        </Button>
                      </div>
                    </div>

                    {isConfirming && (
                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-border/70">
                        <span className="text-xs text-destructive font-medium">
                          Excluir este bloqueio?
                        </span>
                        <div className="flex items-center gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 px-2.5 text-xs"
                            disabled={isDeleting}
                            onClick={() => setConfirmDeleteId(null)}
                          >
                            Cancelar
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="destructive"
                            className="h-7 px-2.5 text-xs"
                            disabled={isDeleting}
                            onClick={() => handleDelete(p)}
                          >
                            {isDeleting ? 'Removendo...' : 'Confirmar'}
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Conflitos */}
        <div className="space-y-2 pt-1">
          <div className="flex items-center justify-between gap-2">
            <p className="field-label">Folgas dentro dos períodos bloqueados</p>
            <Badge
              variant="outline"
              className={cn(
                'text-[11px] font-semibold shadow-none',
                conflicts.length > 0
                  ? 'bg-amber-500/10 text-amber-700 border-amber-500/20 dark:text-amber-300'
                  : 'bg-emerald-500/10 text-emerald-700 border-emerald-500/20 dark:text-emerald-400'
              )}
            >
              {conflicts.length}
            </Badge>
          </div>

          {conflicts.length === 0 ? (
            <div className="flex items-center gap-2 rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-3 text-xs font-medium text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 size={16} className="shrink-0" />
              <span>Nenhuma folga em conflito com os bloqueios ativos.</span>
            </div>
          ) : (
            <>
              <div className="flex items-start gap-2 rounded-xl bg-amber-500/10 border border-amber-500/20 p-3 text-xs text-amber-800 dark:text-amber-300">
                <AlertTriangle size={15} className="shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                <span>
                  <strong>{conflicts.length}</strong> pedido(s) já marcados nesse período. Negue os pendentes ou cancele os aprovados (os créditos são devolvidos).
                </span>
              </div>

              <div className="space-y-2">
                {conflicts.map(({ req, dates, period }) => (
                  <div key={req.id} className="bg-card rounded-xl border border-border p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold truncate text-foreground">
                          {getEmployeeName(req.employee_id)}
                        </p>
                        <p className="text-xs text-muted-foreground flex items-center gap-1 mt-0.5">
                          <MapPin size={11} /> {getEmployeeUnit(req.employee_id) || '—'}
                        </p>
                      </div>
                      <Badge
                        variant="outline"
                        className={cn(
                          'text-[10px] uppercase font-bold shadow-none shrink-0',
                          req.status === 'approved'
                            ? 'bg-emerald-500/10 text-emerald-700 border-emerald-500/20 dark:text-emerald-400'
                            : 'bg-amber-500/10 text-amber-700 border-amber-500/20 dark:text-amber-400'
                        )}
                      >
                        {req.status === 'approved' ? 'Aprovada' : 'Pendente'}
                      </Badge>
                    </div>

                    <div className="flex items-center justify-between gap-2 flex-wrap pt-1 border-t border-border/60">
                      <div className="flex flex-wrap gap-1">
                        {dates.map((d) => (
                          <span
                            key={d}
                            className="px-2 py-0.5 rounded text-[11px] font-medium bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-500/20"
                          >
                            {fmtShort(d)}
                          </span>
                        ))}
                      </div>
                      {req.status === 'pending' ? (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 text-xs font-semibold"
                          disabled={!!busyId}
                          onClick={() => onReject(req.id)}
                        >
                          {busyId === req.id ? '...' : 'Negar'}
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 text-xs font-semibold text-rose-600 dark:text-rose-400 border-rose-300/80 dark:border-rose-900/60 hover:bg-rose-50 dark:hover:bg-rose-950/40 gap-1"
                          onClick={() => onCancelApproved(req, period.reason)}
                        >
                          <RotateCcw size={12} /> Cancelar folga
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
