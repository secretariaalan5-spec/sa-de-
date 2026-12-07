import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/untyped-client';
import { useDataSubscription } from '@/hooks/useDataSubscription';
import { useAuthContext } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from 'sonner';
import { Plus, CalendarOff, AlertTriangle, MapPin, RotateCcw, Lock, List, LayoutGrid } from 'lucide-react';
import { cn } from '@/lib/utils';
import LeaveRequestForm from '@/components/leave/LeaveRequestForm';
import BlackoutPeriodsDialog from '@/components/leave/BlackoutPeriodsDialog';
import LeaveCalendarView from '@/components/leave/LeaveCalendarView';
import { ResponsiveDialog } from '@/components/ui/responsive-dialog';
import { BlackoutPeriod, findBlackout, findConflictingDates, getLocalTodayStr, splitLeaveDatesByAdvance } from '@/lib/leave-blackouts';
import { fetchAllTeamCredits } from '@/lib/fetch-credits';

interface LeaveReq {
  id: string;
  employee_id: string;
  status: string;
  days_requested: number;
  leave_dates: string[];
  observations: string | null;
  created_at: string;
  requested_by: string | null;
  decided_by: string | null;
  decided_at: string | null;
  is_short_notice?: boolean;
  cancelled_at?: string | null;
  cancelled_by?: string | null;
  cancellation_reason?: string | null;
}

interface Employee { id: string; name: string; category_id: string | null; unit_id: string | null; }
interface Schedule { employee_id: string; date: string; }
interface Credit { employee_id: string; amount: number; }
interface Profile { user_id: string; display_name: string; }
interface Category { id: string; name: string; color: string; }
interface Unit { id: string; name: string; }

// ─── Color theme by category (same logic as Schedules.tsx) ───────────────────
const getCategoryColor = (categories: Category[], catName: string) => {
  return catName ? (categories.find(c => c.name === catName)?.color ?? '#6366f1') : '#6366f1';
};

export default function LeaveRequests() {
  const { roleInfo, isAdmin, isChief, isManager, isRH } = useAuthContext();
  const [requests, setRequests] = useState<LeaveReq[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [credits, setCredits] = useState<Credit[]>([]);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [units, setUnits] = useState<Unit[]>([]);
  const [open, setOpen] = useState(false);
  const [activeTab, setActiveTab] = useState('pending');
  const [decidingId, setDecidingId] = useState<string | null>(null);
  const [cancellingRequest, setCancellingRequest] = useState<LeaveReq | null>(null);
  const [cancellationReason, setCancellationReason] = useState('');
  const [cancellingLoading, setCancellingLoading] = useState(false);
  const [blackouts, setBlackouts] = useState<BlackoutPeriod[]>([]);
  const [blackoutOpen, setBlackoutOpen] = useState(false);
  const [viewMode, setViewMode] = useState<'list' | 'calendar'>('list');
  const [initialRequestDates, setInitialRequestDates] = useState<string[]>([]);

  const canRequest = isAdmin || isManager;
  const canApprove = isAdmin || isChief;

  // Saldo real de créditos acumulados na base
  const getTotalCredits = (employeeId: string) => {
    return credits
      .filter(c => c.employee_id === employeeId)
      .reduce((s, c) => s + (Number(c.amount) || 0), 0);
  };

  // Saldo disponível para novas solicitações (descontando solicitações pendentes)
  const getBalance = (employeeId: string) => {
    const totalCredits = getTotalCredits(employeeId);
    const pendingDays = requests
      .filter(r => r.employee_id === employeeId && r.status === 'pending')
      .reduce((s, r) => s + (r.days_requested ?? 0), 0);
    return totalCredits - pendingDays;
  };

  const load = useCallback(async () => {
    const teamId = roleInfo?.team_id;
    if (!teamId) return;

    let employeesQuery = supabase
      .from('employees')
      .select('id, name, category_id, unit_id')
      .eq('active', true)
      .eq('team_id', teamId)
      .order('name');

    if (isChief && !isAdmin && !isRH && roleInfo?.category_ids?.length) {
      employeesQuery = employeesQuery.in('category_id', roleInfo.category_ids);
    }
    if (isManager && !isAdmin && !isRH && roleInfo?.unit_id) {
      employeesQuery = employeesQuery.eq('unit_id', roleInfo.unit_id);
    }

    const [r, e, s, allCredits, p, cats, us, bl] = await Promise.all([
      supabase.from('leave_requests').select('*').eq('team_id', teamId).order('created_at', { ascending: false }).limit(500),
      employeesQuery,
      supabase.from('schedules').select('employee_id, date').eq('team_id', teamId).limit(1000),
      fetchAllTeamCredits(teamId),
      supabase.from('profiles').select('user_id, display_name'),
      supabase.from('categories').select('id, name, color').eq('team_id', teamId),
      supabase.from('units').select('id, name').eq('team_id', teamId),
      supabase.from('leave_blackout_periods').select('id, start_date, end_date, reason, active').eq('team_id', teamId).order('start_date'),
    ]);

    setRequests(r.data ?? []);
    setEmployees(e.data ?? []);
    setSchedules(s.data ?? []);
    setCredits(allCredits);
    setProfiles(p.data ?? []);
    setCategories(cats.data ?? []);
    setUnits(us.data ?? []);
    setBlackouts(bl.data ?? []);
  }, [roleInfo?.team_id, isChief, isAdmin, isRH, roleInfo?.category_ids, isManager, roleInfo?.unit_id]);

  useEffect(() => { load(); }, [load]);
  useDataSubscription(['leave_requests', 'employees', 'schedules', 'leave_credits', 'leave_blackout_periods'], load);

  const handleRequest = async (empId: string, leaveDates: string[], obs: string, isShortNotice: boolean) => {
    const blockedDate = leaveDates.find(d => findBlackout(blackouts, d));
    if (blockedDate) {
      const period = findBlackout(blackouts, blockedDate)!;
      toast.error(`${new Date(blockedDate + 'T12:00:00').toLocaleDateString('pt-BR')} está bloqueado: ${period.reason}.`);
      return;
    }

    const conflictDates = leaveDates.filter(d => schedules.some(s => s.employee_id === empId && s.date === d));
    if (conflictDates.length > 0) {
      const formatted = conflictDates.map(d => new Date(d + 'T12:00:00').toLocaleDateString('pt-BR')).join(', ');
      toast.error(`Conflito: o profissional tem escala em ${formatted}. Remova a escala antes.`);
      return;
    }

    const existingLeaves = requests.filter(r => r.employee_id === empId && (r.status === 'pending' || r.status === 'approved'));
    const allExistingDates = existingLeaves.flatMap(r => r.leave_dates ?? []);
    const duplicateDates = leaveDates.filter(d => allExistingDates.includes(d));
    if (duplicateDates.length > 0) {
      const formatted = duplicateDates.map(d => new Date(d + 'T12:00:00').toLocaleDateString('pt-BR')).join(', ');
      toast.error(`Já existe folga (pendente ou aprovada) em ${formatted}.`);
      return;
    }

    const balance = getBalance(empId);
    if (balance < leaveDates.length) {
      toast.error(`Saldo insuficiente. Saldo atual: ${balance} crédito(s), solicitado: ${leaveDates.length} dia(s).`);
      return;
    }

    const { shortNotice, regular } = splitLeaveDatesByAdvance(leaveDates);
    const { data: { user } } = await supabase.auth.getUser();

    const rowsToInsert = [
      ...(shortNotice.length > 0
        ? [{
            employee_id: empId,
            leave_dates: shortNotice,
            days_requested: shortNotice.length,
            observations: obs || null,
            team_id: roleInfo?.team_id,
            requested_by: user?.id ?? null,
            status: 'pending',
            is_short_notice: true,
          }]
        : []),
      ...(regular.length > 0
        ? [{
            employee_id: empId,
            leave_dates: regular,
            days_requested: regular.length,
            observations: obs || null,
            team_id: roleInfo?.team_id,
            requested_by: user?.id ?? null,
            status: 'pending',
            is_short_notice: false,
          }]
        : []),
    ];

    const { error } = await supabase.from('leave_requests').insert(rowsToInsert);

    if (error) { toast.error(error.message || 'Erro ao solicitar folga.'); return; }
    const hasPast = leaveDates.some(d => d < getLocalTodayStr());
    toast.success(
      rowsToInsert.length > 1
        ? 'Pedido enviado! Dias no prazo e fora do prazo foram separados para análise.'
        : hasPast
          ? 'Pedido de folga retroativa enviado com sucesso!'
          : isShortNotice
            ? 'Pedido enviado para análise da coordenação!'
            : 'Pedido de folga enviado com sucesso!'
    );
    setOpen(false);
    setInitialRequestDates([]);
    load();
  };

  const handleDecision = async (id: string, status: 'approved' | 'rejected') => {
    if (decidingId) return;
    if (status === 'approved') {
      const req = requests.find(r => r.id === id);
      if (req) {
        const blocked = findConflictingDates(blackouts, req.leave_dates ?? []);
        if (blocked.length > 0) {
          const first = blocked[0];
          toast.error(
            `Não é possível aprovar: ${new Date(first.date + 'T12:00:00').toLocaleDateString('pt-BR')} está bloqueado (${first.period.reason}).`
          );
          return;
        }
        const totalCreds = getTotalCredits(req.employee_id);
        if (totalCreds < req.days_requested) {
          toast.error(`Não é possível aprovar: saldo insuficiente (${totalCreds} crédito(s), necessário: ${req.days_requested}).`);
          return;
        }
      }
    }

    setDecidingId(id);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      const { error } = await supabase
        .from('leave_requests')
        .update({ status, decided_by: user?.id ?? null, decided_at: new Date().toISOString() })
        .eq('id', id);

      if (error) { toast.error(error.message || 'Erro ao processar decisão.'); return; }
      toast.success(status === 'approved' ? 'Folga aprovada! Créditos deduzidos.' : 'Folga negada.');
      load();
    } finally {
      setDecidingId(null);
    }
  };

  const handleConfirmCancel = async () => {
    if (!cancellingRequest) return;
    setCancellingLoading(true);
    try {
      const { data: res, error } = await supabase.rpc('cancel_leave_request', {
        p_request_id: cancellingRequest.id,
        p_reason: cancellationReason.trim() || null,
      });

      if (error) {
        toast.error('Erro ao cancelar folga: ' + error.message);
        return;
      }

      if (res && !res.ok) {
        toast.error(res.message || 'Não foi possível cancelar a folga.');
        return;
      }

      toast.success('Folga cancelada com sucesso! Créditos estornados e datas liberadas.');
      setCancellingRequest(null);
      setCancellationReason('');
      load();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : '';
      toast.error('Erro ao cancelar folga: ' + message);
    } finally {
      setCancellingLoading(false);
    }
  };

  const getEmployee = (id: string) => employees.find(e => e.id === id) ?? null;
  const getCategoryName = (catId: string | null) => catId ? (categories.find(c => c.id === catId)?.name ?? '') : '';
  const getUnitName = (unitId: string | null) => unitId ? (units.find(u => u.id === unitId)?.name ?? '') : '';
  const getUserName = (id: string | null) => id ? (profiles.find(p => p.user_id === id)?.display_name ?? null) : null;

  // Filter out leave requests from deleted (inactive) employees
  const activeRequests = requests.filter(r => getEmployee(r.employee_id) !== null);

  const filtered = activeRequests.filter(r => activeTab === 'all' ? true : r.status === activeTab);

  const counts = {
    pending: activeRequests.filter(r => r.status === 'pending').length,
    approved: activeRequests.filter(r => r.status === 'approved').length,
    rejected: activeRequests.filter(r => r.status === 'rejected').length,
    cancelled: activeRequests.filter(r => r.status === 'cancelled').length,
  };

  const todayStr = getLocalTodayStr();
  const conflictCount = activeRequests.filter(
    r =>
      (r.status === 'pending' || r.status === 'approved') &&
      findConflictingDates(blackouts, r.leave_dates ?? []).length > 0
  ).length;

  const roleDescription = isRH
    ? 'Visualização de todos os pedidos'
    : isManager ? 'Solicite folgas para profissionais da sua unidade'
    : isChief ? 'Aprove ou recuse pedidos da sua categoria'
    : 'Todos os pedidos de folga';

  return (
    <div className="space-y-4 animate-fade-in">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold">Pedidos de Folga</h1>
          <p className="text-muted-foreground text-sm">{roleDescription}</p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex bg-muted rounded-lg p-0.5" role="group" aria-label="Alternar visualização">
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={cn('view-toggle-btn px-3 py-1.5 flex items-center gap-1.5 text-xs', viewMode === 'list' && 'active')}
              aria-label="Visualização em lista"
            >
              <List size={14} /> Lista
            </button>
            <button
              type="button"
              onClick={() => setViewMode('calendar')}
              className={cn('view-toggle-btn px-3 py-1.5 flex items-center gap-1.5 text-xs', viewMode === 'calendar' && 'active')}
              aria-label="Visualização em calendário"
            >
              <LayoutGrid size={14} /> Calendário
            </button>
          </div>
          {isAdmin && (
            <Button variant="outline" className="gap-2" onClick={() => setBlackoutOpen(true)}>
              <Lock size={16} /> Bloquear Datas
              {conflictCount > 0 && (
                <Badge
                  variant="destructive"
                  className="ml-0.5 h-5 min-w-[20px] px-1.5 text-[10px] font-bold rounded-full"
                >
                  {conflictCount}
                </Badge>
              )}
            </Button>
          )}
          {canRequest && (
            <Button
              className="gap-2"
              onClick={() => {
                setInitialRequestDates([]);
                setOpen(true);
              }}
            >
              <Plus size={16} /> Solicitar Folga
            </Button>
          )}
        </div>
      </div>

      {/* Aviso de períodos bloqueados ativos */}
      {blackouts.filter(b => b.active && b.end_date >= todayStr).map(b => (
        <div key={b.id} className="flex items-center gap-2 rounded-xl border border-rose-500/20 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
          <Lock size={14} className="shrink-0" />
          <span>
            <b>{b.reason}:</b> folgas bloqueadas de {new Date(b.start_date + 'T12:00:00').toLocaleDateString('pt-BR')} a {new Date(b.end_date + 'T12:00:00').toLocaleDateString('pt-BR')}.
          </span>
        </div>
      ))}

      {viewMode === 'calendar' ? (
        <LeaveCalendarView
          requests={activeRequests}
          employees={employees}
          categories={categories}
          units={units}
          periods={blackouts}
          canApprove={canApprove}
          canRequest={canRequest}
          decidingId={decidingId}
          getTotalCredits={getTotalCredits}
          onApprove={(id) => handleDecision(id, 'approved')}
          onReject={(id) => handleDecision(id, 'rejected')}
          onCancelApproved={(req, reason) => {
            setCancellingRequest(req);
            setCancellationReason(reason ?? '');
          }}
          onRequestForDate={(dateStr) => {
            setInitialRequestDates([dateStr]);
            setOpen(true);
          }}
        />
      ) : (<>
      {/* Summary Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          { key: 'pending',   count: counts.pending,   label: 'Pendentes',  color: 'text-amber-600',    bg: 'bg-amber-500/10',      border: 'border-amber-500/30' },
          { key: 'approved',  count: counts.approved,  label: 'Aprovados',  color: 'text-emerald-600',  bg: 'bg-emerald-500/10',    border: 'border-emerald-500/20' },
          { key: 'rejected',  count: counts.rejected,  label: 'Negados',    color: 'text-destructive',  bg: 'bg-destructive/10',    border: 'border-destructive/20' },
          { key: 'cancelled', count: counts.cancelled, label: 'Cancelados', color: 'text-slate-600 dark:text-slate-400', bg: 'bg-slate-500/10', border: 'border-slate-500/20' },
        ].map(({ key, count, label, color, bg, border }) => (
          <button
            key={key}
            onClick={() => setActiveTab(key)}
            className={cn(
              'rounded-xl border p-4 text-center transition-all hover:shadow-sm active:scale-[0.98]',
              activeTab === key ? `${bg} ${border}` : 'bg-card border-border hover:border-primary/30'
            )}
          >
            <p className={cn('text-2xl font-bold', color)}>{count}</p>
            <p className="text-xs text-muted-foreground mt-0.5">{label}</p>
          </button>
        ))}
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="w-full grid grid-cols-5">
          <TabsTrigger value="pending">Pendentes ({counts.pending})</TabsTrigger>
          <TabsTrigger value="approved">Aprovados</TabsTrigger>
          <TabsTrigger value="rejected">Negados</TabsTrigger>
          <TabsTrigger value="cancelled">Cancelados</TabsTrigger>
          <TabsTrigger value="all">Todos</TabsTrigger>
        </TabsList>
        <TabsContent value={activeTab} className="mt-4">
          {filtered.length === 0 ? (
            <div className="empty-state">
              <CalendarOff className="mx-auto mb-3 text-muted-foreground" size={40} />
              <p className="text-muted-foreground">Nenhum pedido nesta categoria</p>
            </div>
          ) : (
            <div className="space-y-3">
              {filtered.map(req => {
                const emp = getEmployee(req.employee_id);
                const empName = emp?.name ?? '—';
                const cat = getCategoryName(emp?.category_id ?? null);
                const unit = getUnitName(emp?.unit_id ?? null);
                const catColor = getCategoryColor(categories, cat);
                const initials = empName.split(' ').slice(0, 2).map(w => w[0]).join('').toUpperCase();
                const empTotalCredits = getTotalCredits(req.employee_id);
                const cardBlackouts =
                  req.status === 'pending' || req.status === 'approved'
                    ? findConflictingDates(blackouts, req.leave_dates ?? [])
                    : [];
                const hasBlackoutConflict = cardBlackouts.length > 0;

                const statusStyle = req.status === 'approved'
                  ? { label: 'Aprovado', bg: 'bg-white/90 text-emerald-700' }
                  : req.status === 'rejected'
                  ? { label: 'Negado', bg: 'bg-white/90 text-destructive' }
                  : req.status === 'cancelled'
                  ? { label: 'Cancelado', bg: 'bg-white/90 text-slate-600 dark:text-slate-300' }
                  : { label: 'Pendente', bg: 'bg-white/90 text-amber-700' };

                return (
                  <div 
                    key={req.id} 
                    className="rounded-xl overflow-hidden shadow-sm hover:shadow-md transition-shadow p-4 flex flex-col gap-3"
                    style={{ backgroundColor: `${catColor}15` }}
                  >
                    {/* ── Top Row ─────────────────────────── */}
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        {/* Avatar */}
                        <div
                          className="w-9 h-9 rounded-full flex items-center justify-center shrink-0 font-bold text-sm border"
                          style={{ borderColor: catColor, color: catColor }}
                        >
                          {initials}
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="font-bold text-[15px] leading-tight truncate text-foreground">{empName}</p>
                          <div className="flex gap-x-3 gap-y-1 mt-1 flex-wrap text-foreground/80">
                            {cat && (
                              <span className="flex items-center gap-1.5 text-[12px] font-medium whitespace-nowrap">
                                <div className="w-2 h-2 rounded-full" style={{ backgroundColor: catColor }} />
                                <span style={{ color: catColor }}>{cat}</span>
                              </span>
                            )}
                            {unit && (
                              <span className="flex items-center gap-1 text-[12px] text-muted-foreground whitespace-nowrap">
                                <MapPin size={12} /> {unit}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                      <span className={cn('text-[10px] uppercase font-bold px-2.5 py-1 rounded-full shrink-0 shadow-sm', statusStyle.bg)}>
                        {statusStyle.label}
                      </span>
                    </div>

                    {/* ── Days + date chips ────────────────────────────────────── */}
                    <div className="flex flex-col sm:flex-row sm:items-center gap-x-3 gap-y-1.5 mt-1 text-foreground/80">
                      <span className="text-[13px] font-medium whitespace-nowrap">
                        {req.days_requested} {req.days_requested > 1 ? 'dias solicitados' : 'dia solicitado'}:
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {req.leave_dates?.map(d => (
                          <span key={d} className="px-2 py-0.5 rounded text-[11px] font-medium bg-black/5 dark:bg-white/10 text-foreground">
                            {new Date(d + 'T12:00:00').toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })}
                          </span>
                        ))}
                      </div>
                    </div>

                    {/* ── Short-notice / blackout conflict / observations ────────────────────────────────────── */}
                    {(hasBlackoutConflict || req.is_short_notice || req.observations) && (
                      <div className="space-y-2 mt-1">
                        {hasBlackoutConflict && (
                          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-500/20 mr-1.5">
                            <Lock size={11} className="shrink-0" />
                            <span>Bloqueio ativo: {cardBlackouts[0].period.reason}</span>
                          </div>
                        )}
                        {req.is_short_notice && (
                          req.leave_dates?.some(d => d < (req.created_at ? req.created_at.split('T')[0] : '')) ? (
                            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium bg-purple-500/10 text-purple-800 dark:text-purple-300 border border-purple-500/20">
                              <span className="w-1.5 h-1.5 rounded-full bg-purple-500 shrink-0" />
                              <span>Retroativo</span>
                            </div>
                          ) : (
                            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium bg-amber-500/10 text-amber-800 dark:text-amber-300 border border-amber-500/20">
                              <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />
                              <span>Prazo reduzido (&lt; 7 dias)</span>
                            </div>
                          )
                        )}
                        {req.observations && (
                          <div className="p-2.5 rounded-lg bg-black/5 dark:bg-white/5 border border-black/5 dark:border-white/5 text-xs text-foreground/90">
                            <span className="font-semibold text-foreground mr-1.5">Motivo:</span>
                            <span>{req.observations}</span>
                          </div>
                        )}
                      </div>
                    )}

                    {/* ── Footer: audit + balance + actions ────────────────────────────────────── */}
                    <div className="flex items-center justify-between mt-1 pt-3 border-t border-black/5 dark:border-white/10 gap-2 flex-wrap">
                      <div className="flex flex-col gap-0.5 text-[11px] text-muted-foreground font-medium">
                        <span>
                          Solicitado por <b>{getUserName(req.requested_by) ?? 'Desconhecido'}</b>{' '}
                          em {new Date(req.created_at).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })}
                        </span>
                        {req.status === 'cancelled' ? (
                          <>
                            <span>
                              Cancelado por <b>{getUserName(req.cancelled_by) ?? 'Desconhecido'}</b>{' '}
                              em {req.cancelled_at && new Date(req.cancelled_at).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })}
                            </span>
                            {req.cancellation_reason && (
                              <span className="text-foreground/80 italic">
                                Motivo: {req.cancellation_reason}
                              </span>
                            )}
                          </>
                        ) : req.decided_by ? (
                          <span>
                            {req.status === 'approved' ? 'Aprovado' : 'Negado'} por{' '}
                            <b>{getUserName(req.decided_by) ?? 'Desconhecido'}</b>{' '}
                            em {req.decided_at && new Date(req.decided_at).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })}
                          </span>
                        ) : null}
                      </div>

                      {/* Balance + decision buttons */}
                      {canApprove && req.status === 'pending' && (
                        <div className="flex items-center gap-2 shrink-0">
                          <div className={cn(
                            'flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold border',
                            empTotalCredits >= req.days_requested
                              ? 'bg-black/5 dark:bg-white/10 border-transparent text-foreground'
                              : 'bg-red-500/20 border-red-500/30 text-destructive'
                          )}>
                            <span className="opacity-70">Saldo:</span> {empTotalCredits}
                          </div>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-auto min-h-[44px] lg:min-h-8 px-3 text-xs font-bold border border-black/10 dark:border-white/20 hover:bg-black/5 dark:hover:bg-white/10 transition-colors text-foreground"
                            disabled={!!decidingId}
                            onClick={() => handleDecision(req.id, 'rejected')}
                          >
                            {decidingId === req.id ? '...' : 'Negar'}
                          </Button>
                          <Button
                            size="sm"
                            className="h-auto min-h-[44px] lg:min-h-8 px-4 text-xs font-bold bg-black text-white hover:bg-black/80 shadow-sm transition-colors cursor-pointer disabled:cursor-not-allowed"
                            disabled={!!decidingId || empTotalCredits < req.days_requested || hasBlackoutConflict}
                            onClick={() => handleDecision(req.id, 'approved')}
                            title={
                              hasBlackoutConflict
                                ? `Data bloqueada: ${cardBlackouts[0].period.reason}`
                                : empTotalCredits < req.days_requested
                                ? 'Saldo de créditos insuficiente'
                                : 'Aprovar folga'
                            }
                          >
                            {decidingId === req.id ? '...' : 'Aprovar'}
                          </Button>
                        </div>
                      )}

                      {/* Ação para Folga Aprovada: Cancelar / Revogar Folga */}
                      {canApprove && req.status === 'approved' && (
                        <div className="flex items-center gap-2 shrink-0">
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-auto min-h-[44px] lg:min-h-8 px-3 text-xs font-semibold text-rose-600 dark:text-rose-400 border-rose-300/80 dark:border-rose-900/60 hover:bg-rose-50 dark:hover:bg-rose-950/40 gap-1.5 transition-colors"
                            onClick={() => {
                              setCancellingRequest(req);
                              setCancellationReason('');
                            }}
                          >
                            <RotateCcw size={13} />
                            Cancelar Folga
                          </Button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </TabsContent>
      </Tabs>
      </>)}

      <BlackoutPeriodsDialog
        open={blackoutOpen}
        onOpenChange={setBlackoutOpen}
        teamId={roleInfo?.team_id}
        periods={blackouts}
        requests={activeRequests}
        getEmployeeName={(id) => getEmployee(id)?.name ?? '—'}
        getEmployeeUnit={(id) => getUnitName(getEmployee(id)?.unit_id ?? null)}
        onChanged={load}
        onReject={(id) => handleDecision(id, 'rejected')}
        onCancelApproved={(req, reason) => {
          setBlackoutOpen(false);
          setCancellingRequest(req);
          setCancellationReason(reason);
        }}
        busyId={decidingId}
      />

      {/* Leave Request Dialog */}
      <ResponsiveDialog 
        open={open} 
        onOpenChange={(isOpen) => {
          setOpen(isOpen);
          if (!isOpen) setInitialRequestDates([]);
        }}
        title="Solicitar Folga"
        description="Selecione os dias desejados no calendário."
      >
        <LeaveRequestForm
          employees={employees}
          categories={categories}
          units={units}
          getBalance={getBalance}
          blackouts={blackouts}
          initialDates={initialRequestDates}
          onSubmit={handleRequest}
          onCancel={() => {
            setOpen(false);
            setInitialRequestDates([]);
          }}
        />
      </ResponsiveDialog>

      {/* Dialog de Confirmação de Cancelamento de Folga */}
      <Dialog open={!!cancellingRequest} onOpenChange={(isOpen) => !isOpen && setCancellingRequest(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-rose-600 dark:text-rose-400">
              <RotateCcw size={18} />
              Cancelar Folga Aprovada
            </DialogTitle>
            <DialogDescription>
              Esta ação cancelará a folga previamente aprovada para este profissional.
            </DialogDescription>
          </DialogHeader>

          {cancellingRequest && (
            <div className="space-y-4 pt-1">
              <div className="p-3.5 rounded-xl bg-muted/60 border border-border/60 text-xs space-y-2">
                <div className="flex justify-between items-center">
                  <span className="text-muted-foreground">Profissional:</span>
                  <span className="font-bold text-foreground">
                    {getEmployee(cancellingRequest.employee_id)?.name ?? '—'}
                  </span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-muted-foreground">Quantidade de dias:</span>
                  <span className="font-semibold text-foreground">
                    {cancellingRequest.days_requested} {cancellingRequest.days_requested > 1 ? 'dias' : 'dia'}
                  </span>
                </div>
                <div className="flex justify-between items-start gap-2">
                  <span className="text-muted-foreground shrink-0">Datas da folga:</span>
                  <div className="flex flex-wrap justify-end gap-1">
                    {cancellingRequest.leave_dates?.map((d) => (
                      <span key={d} className="px-2 py-0.5 rounded text-[11px] font-medium bg-background border">
                        {new Date(d + 'T12:00:00').toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })}
                      </span>
                    ))}
                  </div>
                </div>
              </div>

              <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/20 text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2">
                <AlertTriangle size={16} className="shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                <div>
                  <strong>O que acontecerá ao confirmar:</strong>
                  <ul className="list-disc list-inside mt-1 space-y-0.5 opacity-90">
                    <li>Os <strong>{cancellingRequest.days_requested} crédito(s)</strong> serão devolvidos ao saldo do profissional.</li>
                    <li>As datas ficarão <strong>liberadas imediatamente</strong> para o profissional ser escalado.</li>
                    <li>A folga constará como <strong>Cancelada</strong> no histórico.</li>
                  </ul>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-foreground">
                  Motivo ou justificativa do cancelamento (opcional):
                </label>
                <textarea
                  value={cancellationReason}
                  onChange={(e) => setCancellationReason(e.target.value)}
                  placeholder="Ex: Profissional desistiu da folga e estará disponível / Troca de planos"
                  className="w-full text-xs p-2.5 rounded-lg border border-border bg-background focus:outline-none focus:ring-2 focus:ring-primary/20 min-h-[70px] resize-none text-foreground"
                  maxLength={300}
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={cancellingLoading}
                  onClick={() => setCancellingRequest(null)}
                >
                  Voltar
                </Button>
                <Button
                  type="button"
                  size="sm"
                  className="bg-rose-600 hover:bg-rose-700 text-white gap-1.5 font-bold"
                  disabled={cancellingLoading}
                  onClick={handleConfirmCancel}
                >
                  {cancellingLoading ? (
                    'Cancelando...'
                  ) : (
                    <>
                      <RotateCcw size={14} />
                      Confirmar Cancelamento
                    </>
                  )}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
