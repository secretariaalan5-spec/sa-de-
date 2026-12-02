/**
 * Calendário mensal de folgas (alinhado ao padrão visual de Schedules.tsx).
 * Verde = aprovada, Amarelo = pendente. Dias bloqueados aparecem destacados com cadeado.
 */
import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import {
  ChevronLeft,
  ChevronRight,
  Lock,
  MapPin,
  CalendarOff,
  CheckCircle2,
  Clock,
  Plus,
  RotateCcw,
} from 'lucide-react';
import { cn, getCategoryChipStyle } from '@/lib/utils';
import {
  BlackoutPeriod,
  BlackoutLeaveReq,
  findBlackout,
  findConflictingDates,
  getLocalTodayStr,
} from '@/lib/leave-blackouts';

interface Employee {
  id: string;
  name: string;
  category_id: string | null;
  unit_id: string | null;
}

interface Category {
  id: string;
  name: string;
  color: string;
}

interface Unit {
  id: string;
  name: string;
}

interface Props<T extends BlackoutLeaveReq> {
  requests: T[];
  employees: Employee[];
  categories: Category[];
  units: Unit[];
  periods: BlackoutPeriod[];
  canApprove?: boolean;
  canRequest?: boolean;
  decidingId?: string | null;
  getTotalCredits?: (employeeId: string) => number;
  onApprove?: (id: string) => Promise<void> | void;
  onReject?: (id: string) => Promise<void> | void;
  onCancelApproved?: (req: T, reason?: string) => void;
  onRequestForDate?: (dateStr: string) => void;
}

const weekDays = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

export default function LeaveCalendarView<T extends BlackoutLeaveReq>({
  requests,
  employees,
  categories,
  units,
  periods,
  canApprove = false,
  canRequest = false,
  decidingId = null,
  getTotalCredits,
  onApprove,
  onReject,
  onCancelApproved,
  onRequestForDate,
}: Props<T>) {
  const [currentDate, setCurrentDate] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const [filterUnit, setFilterUnit] = useState('all');
  const [filterCat, setFilterCat] = useState('all');
  const [selectedDay, setSelectedDay] = useState<string | null>(null);

  const year = currentDate.getFullYear();
  const month = currentDate.getMonth();
  const monthLabel = currentDate.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const firstDayOfWeek = new Date(year, month, 1).getDay();

  const getDateStr = (day: number) =>
    `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

  const todayStr = getLocalTodayStr();

  const empMap = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);

  // Mapa data -> folgas (apenas pendentes/aprovadas, respeitando filtros de unidade e categoria)
  const byDate = useMemo(() => {
    const map = new Map<string, { req: T; emp: Employee }[]>();
    requests.forEach((r) => {
      if (r.status !== 'pending' && r.status !== 'approved') return;
      const emp = empMap.get(r.employee_id);
      if (!emp) return;
      if (filterUnit !== 'all' && emp.unit_id !== filterUnit) return;
      if (filterCat !== 'all' && emp.category_id !== filterCat) return;
      (r.leave_dates ?? []).forEach((d) => {
        if (!map.has(d)) map.set(d, []);
        map.get(d)!.push({ req: r, emp });
      });
    });
    map.forEach((list) => list.sort((a, b) => a.emp.name.localeCompare(b.emp.name)));
    return map;
  }, [requests, empMap, filterUnit, filterCat]);

  const calendarDays = useMemo(() => {
    const days: (number | null)[] = [];
    for (let i = 0; i < firstDayOfWeek; i++) days.push(null);
    for (let d = 1; d <= daysInMonth; d++) days.push(d);
    return days;
  }, [firstDayOfWeek, daysInMonth]);

  const monthPrefix = `${year}-${String(month + 1).padStart(2, '0')}`;

  // KPIs do mês (afetados pelos filtros ativos)
  const kpiMetrics = useMemo(() => {
    const approvedIds = new Set<string>();
    const pendingIds = new Set<string>();
    byDate.forEach((list, dateStr) => {
      if (!dateStr.startsWith(monthPrefix)) return;
      list.forEach(({ req }) => {
        if (req.status === 'approved') approvedIds.add(req.id);
        if (req.status === 'pending') pendingIds.add(req.id);
      });
    });

    let blockedDays = 0;
    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${monthPrefix}-${String(d).padStart(2, '0')}`;
      if (findBlackout(periods, dateStr)) blockedDays++;
    }

    return {
      approved: approvedIds.size,
      pending: pendingIds.size,
      blockedDays,
    };
  }, [byDate, monthPrefix, daysInMonth, periods]);

  const getCatColor = (catId: string | null) =>
    catId ? (categories.find((c) => c.id === catId)?.color ?? '#6366f1') : '#6366f1';
  const getCatName = (catId: string | null) =>
    catId ? (categories.find((c) => c.id === catId)?.name ?? '') : '';
  const getUnitName = (id: string | null) => (id ? (units.find((u) => u.id === id)?.name ?? '') : '');

  const changeMonth = (delta: number) => {
    setCurrentDate(new Date(year, month + delta, 1));
    setSelectedDay(null);
  };

  const selectedList = selectedDay ? (byDate.get(selectedDay) ?? []) : [];
  const selectedBlackout = selectedDay ? findBlackout(periods, selectedDay) : null;

  return (
    <div className="space-y-4">
      {/* KPI strip (mesmo padrão de Schedules.tsx) */}
      <div className="grid grid-cols-3 gap-3">
        <div className="bg-card rounded-xl border border-border p-3 flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-emerald-500/10 flex items-center justify-center shrink-0">
            <CheckCircle2 size={18} className="text-emerald-600" />
          </div>
          <div>
            <p className="text-xl font-bold leading-none text-emerald-600">{kpiMetrics.approved}</p>
            <p className="text-[11px] text-muted-foreground mt-0.5">
              Aprovada{kpiMetrics.approved !== 1 ? 's' : ''} no mês
            </p>
          </div>
        </div>

        <div className="bg-card rounded-xl border border-border p-3 flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-amber-500/10 flex items-center justify-center shrink-0">
            <Clock size={18} className="text-amber-600" />
          </div>
          <div>
            <p className="text-xl font-bold leading-none text-amber-600">{kpiMetrics.pending}</p>
            <p className="text-[11px] text-muted-foreground mt-0.5">
              Pendente{kpiMetrics.pending !== 1 ? 's' : ''} no mês
            </p>
          </div>
        </div>

        <div className="bg-card rounded-xl border border-border p-3 flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-rose-500/10 flex items-center justify-center shrink-0">
            <Lock size={18} className="text-rose-600" />
          </div>
          <div>
            <p className="text-xl font-bold leading-none text-rose-600">{kpiMetrics.blockedDays}</p>
            <p className="text-[11px] text-muted-foreground mt-0.5">
              Dia{kpiMetrics.blockedDays !== 1 ? 's' : ''} bloqueado{kpiMetrics.blockedDays !== 1 ? 's' : ''}
            </p>
          </div>
        </div>
      </div>

      {/* Barra de navegação e filtros */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-card rounded-xl border border-border p-3">
        <div className="flex items-center gap-1 bg-muted/60 rounded-xl border border-border px-1.5 py-1">
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            onClick={() => changeMonth(-1)}
            aria-label="Mês anterior"
          >
            <ChevronLeft size={15} />
          </Button>
          <span className="text-xs sm:text-sm font-semibold capitalize px-1 min-w-[110px] sm:min-w-[140px] text-center">
            {monthLabel}
          </span>
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            onClick={() => changeMonth(1)}
            aria-label="Próximo mês"
          >
            <ChevronRight size={15} />
          </Button>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <Select value={filterUnit} onValueChange={setFilterUnit}>
            <SelectTrigger className="h-9 w-[160px] text-xs">
              <SelectValue placeholder="Unidade" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Todas as unidades</SelectItem>
              {[...units]
                .sort((a, b) => a.name.localeCompare(b.name))
                .map((u) => (
                  <SelectItem key={u.id} value={u.id}>
                    {u.name}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>

          <Select value={filterCat} onValueChange={setFilterCat}>
            <SelectTrigger className="h-9 w-[160px] text-xs">
              <SelectValue placeholder="Categoria" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Todas as categorias</SelectItem>
              {[...categories]
                .sort((a, b) => a.name.localeCompare(b.name))
                .map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* Legenda discreta */}
      <div className="flex items-center gap-3 sm:gap-4 flex-wrap text-[11px] text-muted-foreground px-1">
        {[...categories]
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((c) => (
            <span key={c.id} className="flex items-center gap-1.5">
              <span
                className="w-2.5 h-2.5 rounded-full shrink-0"
                style={{ backgroundColor: c.color }}
              />
              {c.name}
            </span>
          ))}
        <span className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-sm border border-dashed border-muted-foreground shrink-0" />
          Pendente (tracejado)
        </span>
        <span className="flex items-center gap-1.5">
          <Lock size={11} className="text-rose-600 dark:text-rose-400 shrink-0" /> Período bloqueado
        </span>
      </div>

      {/* Grade mensal dentro de .page-card (igual Schedules.tsx) */}
      <div className="page-card p-2 sm:p-3 overflow-hidden">
        <div className="calendar-grid grid grid-cols-7 gap-px bg-border rounded-xl overflow-hidden border border-border shadow-xs">
          {weekDays.map((d) => (
            <div
              key={d}
              className="bg-primary text-primary-foreground text-center py-2.5 text-[11px] sm:text-xs font-semibold tracking-wide"
            >
              {d}
            </div>
          ))}
          {calendarDays.map((day, i) => {
            if (day === null) {
              return <div key={`e-${i}`} className="bg-card/60 min-h-[64px] sm:min-h-[88px]" />;
            }
            const dateStr = getDateStr(day);
            const list = byDate.get(dateStr) ?? [];
            const blackout = findBlackout(periods, dateStr);
            const isToday = dateStr === todayStr;
            const isSelected = selectedDay === dateStr;

            return (
              <div
                key={day}
                role="button"
                tabIndex={0}
                onClick={() => setSelectedDay(dateStr)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSelectedDay(dateStr);
                  }
                }}
                className={cn(
                  'bg-card min-h-[64px] sm:min-h-[88px] p-1 sm:p-1.5 relative transition-all duration-150 cursor-pointer select-none',
                  'hover:bg-accent/10 hover:shadow-xs active:scale-[0.99] group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary',
                  isToday && 'ring-2 ring-primary ring-inset font-bold',
                  isSelected && 'bg-primary/10 ring-2 ring-primary ring-inset',
                  blackout && !isSelected && 'bg-rose-50/70 dark:bg-rose-950/25'
                )}
                title={blackout ? `${blackout.reason} (clique para ver detalhes)` : `Clique para ver folgas do dia ${day}`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span
                    className={cn(
                      'text-[10px] sm:text-xs font-semibold inline-flex items-center justify-center w-5 h-5 sm:w-6 sm:h-6 rounded-full transition-colors',
                      isToday
                        ? 'bg-primary text-primary-foreground'
                        : 'text-foreground group-hover:text-primary'
                    )}
                  >
                    {day}
                  </span>
                  {blackout && (
                    <Lock
                      size={11}
                      className="text-rose-600 dark:text-rose-400 shrink-0"
                      aria-label={`Bloqueado: ${blackout.reason}`}
                    />
                  )}
                </div>

                <div className="mt-0.5 space-y-0.5 overflow-hidden">
                  {list.slice(0, 2).map(({ req, emp }) => {
                    const catColor = getCatColor(emp.category_id);
                    const chipStyle = getCategoryChipStyle(catColor);
                    return (
                      <div
                        key={req.id}
                        style={chipStyle}
                        className={cn(
                          'text-[8px] sm:text-[10px] px-1 sm:px-1.5 py-0.5 rounded truncate font-medium',
                          req.status === 'pending' && 'opacity-80 border border-dashed border-current',
                          blackout && 'ring-1 ring-rose-500/60'
                        )}
                        title={emp.name}
                      >
                        {emp.name.split(' ')[0]}
                      </div>
                    );
                  })}
                  {list.length > 2 && (
                    <div className="text-[8px] sm:text-[10px] font-semibold text-primary bg-primary/10 group-hover:bg-primary/20 rounded py-0.5 text-center transition-colors">
                      +{list.length - 2}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Modal Detalhes do Dia (mesmo padrão de Schedules.tsx) */}
      <Dialog open={selectedDay !== null} onOpenChange={(openState) => !openState && setSelectedDay(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader className="pb-3 border-b border-border text-left">
            <DialogTitle className="text-base font-semibold capitalize text-foreground">
              {selectedDay &&
                new Date(selectedDay + 'T12:00:00').toLocaleDateString('pt-BR', {
                  weekday: 'long',
                  day: 'numeric',
                  month: 'long',
                })}
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground mt-0.5 flex items-center gap-1.5 flex-wrap">
              <span>
                {selectedList.length}{' '}
                {selectedList.length === 1 ? 'profissional de folga' : 'profissionais de folga'}
              </span>
              {selectedBlackout && (
                <span className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400 font-medium">
                  • <Lock size={11} /> {selectedBlackout.reason}
                </span>
              )}
            </DialogDescription>
          </DialogHeader>

          {selectedBlackout && (
            <div className="flex items-center gap-2 rounded-lg bg-rose-500/10 border border-rose-500/20 p-2.5 text-xs text-rose-700 dark:text-rose-300">
              <Lock size={13} className="shrink-0" />
              <span>
                <b>{selectedBlackout.reason}:</b> novas solicitações e aprovações estão bloqueadas neste dia.
              </span>
            </div>
          )}

          {selectedList.length === 0 ? (
            <div className="py-8 text-center text-muted-foreground space-y-1">
              <CalendarOff className="mx-auto mb-2 text-muted-foreground/70" size={28} />
              <p className="text-sm font-medium text-foreground">Ninguém de folga neste dia</p>
              <p className="text-xs text-muted-foreground">Não há pedidos pendentes ou aprovados nesta data.</p>
            </div>
          ) : (
            <div className="space-y-2 max-h-[50vh] overflow-y-auto py-1 pr-1">
              {selectedList.map(({ req, emp }) => {
                const color = getCatColor(emp.category_id);
                const cat = getCatName(emp.category_id);
                const unit = getUnitName(emp.unit_id);
                const initials = emp.name
                  .split(' ')
                  .slice(0, 2)
                  .map((w) => w[0])
                  .join('')
                  .toUpperCase();
                const reqBlackouts = findConflictingDates(periods, req.leave_dates ?? []);
                const hasBlackoutConflict = reqBlackouts.length > 0;
                const totalCreds = getTotalCredits ? getTotalCredits(req.employee_id) : undefined;
                const insufficientCredits = totalCreds !== undefined && totalCreds < req.days_requested;

                return (
                  <div
                    key={req.id}
                    className="p-3 rounded-lg border border-border bg-card hover:bg-muted/30 transition-colors flex flex-col gap-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div
                          className="w-8 h-8 rounded-full flex items-center justify-center shrink-0 font-bold text-xs border"
                          style={{ borderColor: color, color }}
                        >
                          {initials}
                        </div>
                        <div className="min-w-0">
                          <p className="font-semibold text-sm text-foreground truncate">{emp.name}</p>
                          <div className="flex items-center gap-1.5 text-xs text-muted-foreground flex-wrap mt-0.5">
                            {cat && (
                              <span className="font-medium" style={{ color }}>
                                {cat}
                              </span>
                            )}
                            {cat && unit && <span>•</span>}
                            {unit && (
                              <span className="flex items-center gap-1">
                                <MapPin size={11} /> {unit}
                              </span>
                            )}
                          </div>
                        </div>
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

                    {hasBlackoutConflict && (
                      <div className="flex items-center gap-1.5 text-[11px] font-medium text-rose-700 dark:text-rose-300 bg-rose-500/10 border border-rose-500/20 px-2 py-1 rounded">
                        <Lock size={11} className="shrink-0" />
                        <span>Em conflito com bloqueio: {reqBlackouts[0].period.reason}</span>
                      </div>
                    )}

                    {canApprove && (
                      <div className="flex items-center justify-end gap-1.5 pt-1.5 border-t border-border/60">
                        {req.status === 'pending' && (
                          <>
                            {onReject && (
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 px-2.5 text-xs font-semibold"
                                disabled={!!decidingId}
                                onClick={() => onReject(req.id)}
                              >
                                {decidingId === req.id ? '...' : 'Negar'}
                              </Button>
                            )}
                            {onApprove && (
                              <Button
                                size="sm"
                                className="h-7 px-3 text-xs font-semibold"
                                disabled={!!decidingId || hasBlackoutConflict || insufficientCredits}
                                title={
                                  hasBlackoutConflict
                                    ? `Data bloqueada: ${reqBlackouts[0].period.reason}`
                                    : insufficientCredits
                                    ? 'Saldo de créditos insuficiente'
                                    : 'Aprovar folga'
                                }
                                onClick={() => onApprove(req.id)}
                              >
                                {decidingId === req.id ? '...' : 'Aprovar'}
                              </Button>
                            )}
                          </>
                        )}
                        {req.status === 'approved' && onCancelApproved && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 px-2.5 text-xs font-semibold text-rose-600 dark:text-rose-400 border-rose-300/80 dark:border-rose-900/60 hover:bg-rose-50 dark:hover:bg-rose-950/40 gap-1"
                            onClick={() => {
                              setSelectedDay(null);
                              onCancelApproved(req, selectedBlackout?.reason);
                            }}
                          >
                            <RotateCcw size={12} /> Cancelar Folga
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <div className="flex items-center justify-between gap-2 pt-3 border-t border-border mt-1">
            {canRequest && onRequestForDate && !selectedBlackout && selectedDay && (
              <Button
                variant="default"
                size="sm"
                className="gap-1.5"
                onClick={() => {
                  const dateToRequest = selectedDay;
                  setSelectedDay(null);
                  onRequestForDate(dateToRequest);
                }}
              >
                <Plus size={14} /> Solicitar Folga Neste Dia
              </Button>
            )}
            <Button variant="outline" size="sm" className="ml-auto" onClick={() => setSelectedDay(null)}>
              Fechar
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
