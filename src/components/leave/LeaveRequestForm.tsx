import { useState, useMemo, useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Popover, PopoverTrigger, PopoverContent } from '@/components/ui/popover';
import { Command, CommandInput, CommandList, CommandEmpty, CommandGroup, CommandItem } from '@/components/ui/command';
import { ChevronLeft, ChevronRight, AlertTriangle, Check, ChevronsUpDown, MapPin, Tag, Lock } from 'lucide-react';
import { toast } from 'sonner';
import { cn, scoreSearchQuery } from '@/lib/utils';
import { BlackoutPeriod, findBlackout, getLocalTodayStr } from '@/lib/leave-blackouts';

interface Employee {
  id: string;
  name: string;
  category_id: string | null;
  unit_id: string | null;
}

interface Category { id: string; name: string; color: string; }
interface Unit { id: string; name: string; }

interface Props {
  employees: Employee[];
  categories: Category[];
  units: Unit[];
  getBalance: (empId: string) => number;
  blackouts?: BlackoutPeriod[];
  initialDates?: string[];
  onSubmit: (empId: string, dates: string[], obs: string, isShortNotice: boolean) => Promise<void>;
  onCancel: () => void;
}

export default function LeaveRequestForm({ employees, categories, units, getBalance, blackouts = [], initialDates = [], onSubmit, onCancel }: Props) {
  const [empId, setEmpId] = useState('');
  const [openCombobox, setOpenCombobox] = useState(false);
  const [obs, setObs] = useState('');
  const [selectedDates, setSelectedDates] = useState<string[]>(() =>
    initialDates.filter((d) => !findBlackout(blackouts, d))
  );
  const [currentDate, setCurrentDate] = useState(() => {
    if (initialDates.length > 0) {
      const [y, m] = initialDates[0].split('-').map(Number);
      if (y && m) return new Date(y, m - 1, 1);
    }
    return new Date();
  });
  const [submitting, setSubmitting] = useState(false);
  const [acceptedTerm, setAcceptedTerm] = useState(false);

  const blackoutsRef = useRef(blackouts);
  blackoutsRef.current = blackouts;
  const initialDatesKey = initialDates.join(',');

  useEffect(() => {
    if (!initialDatesKey) return;
    const dates = initialDatesKey.split(',');
    const allowed = dates.filter((d) => !findBlackout(blackoutsRef.current, d));
    setSelectedDates(allowed);
    const [y, m] = dates[0].split('-').map(Number);
    if (y && m) setCurrentDate(new Date(y, m - 1, 1));
  }, [initialDatesKey]);

  useEffect(() => {
    setSelectedDates((prev) => prev.filter((d) => !findBlackout(blackouts, d)));
  }, [blackouts]);

  const year = currentDate.getFullYear();
  const month = currentDate.getMonth();
  const monthLabel = new Date(year, month).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
  const weekDays = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const firstDayOfWeek = new Date(year, month, 1).getDay();

  const calendarDays = useMemo(() => {
    const days: (number | null)[] = [];
    for (let i = 0; i < firstDayOfWeek; i++) days.push(null);
    for (let d = 1; d <= daysInMonth; d++) days.push(d);
    return days;
  }, [firstDayOfWeek, daysInMonth]);

  const getDateStr = (day: number) =>
    `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

  // Períodos bloqueados ativos que tocam o mês exibido
  const monthStart = getDateStr(1);
  const monthEnd = getDateStr(daysInMonth);
  const monthBlackouts = blackouts.filter(b => b.active && b.start_date <= monthEnd && b.end_date >= monthStart);

  const today = new Date();
  const isToday = (day: number) =>
    day === today.getDate() && month === today.getMonth() && year === today.getFullYear();

  // Janela de 7 dias contando hoje (hoje até hoje + 6 exige justificativa; a partir de hoje + 7 é normal)
  const minAdvanceDate = new Date();
  minAdvanceDate.setDate(minAdvanceDate.getDate() + 7);
  const minAdvanceDateStr = getLocalTodayStr(minAdvanceDate);

  const todayStr = getLocalTodayStr();
  const isPast = (day: number) => getDateStr(day) < todayStr;
  const isUnderMinAdvance = (day: number) => getDateStr(day) < minAdvanceDateStr;
  
  const balance = empId ? getBalance(empId) : 0;
  const maxSelectableDays = empId ? Math.max(0, Math.floor(balance)) : 0;

  const getUnitName = (unitId: string | null) => unitId ? (units.find(u => u.id === unitId)?.name ?? '') : '';
  const getCategoryName = (catId: string | null) => catId ? (categories.find(c => c.id === catId)?.name ?? '') : '';
  const getCategoryColor = (catId: string | null) => catId ? (categories.find(c => c.id === catId)?.color ?? '#6366f1') : '#6366f1';

  const handleDayClick = (day: number) => {
    const dateStr = getDateStr(day);
    const blocked = findBlackout(blackouts, dateStr);
    if (blocked) {
      toast.error(`Dia bloqueado (${blocked.reason}): folgas indisponíveis neste período.`);
      return;
    }

    if (!empId) {
      toast.warning('Selecione primeiro o profissional acima para escolher os dias da folga.');
      setOpenCombobox(true);
      return;
    }

    if (selectedDates.includes(dateStr)) {
      setSelectedDates(prev => prev.filter(d => d !== dateStr));
      return;
    }

    if (maxSelectableDays <= 0) {
      toast.error('Este profissional não possui saldo de créditos disponível para solicitar folga.');
      return;
    }

    if (selectedDates.length >= maxSelectableDays) {
      toast.warning(`Limite do saldo atingido: este profissional possui ${maxSelectableDays} dia(s) disponível(is).`);
      return;
    }

    setSelectedDates(prev => [...prev, dateStr].sort());
  };

  // Check if any selected date is in the past (retroactive)
  const hasRetroactiveDates = useMemo(() => {
    return selectedDates.some(d => d < todayStr);
  }, [selectedDates, todayStr]);

  // Check if any selected date is within the 7-day advance window (including past)
  const hasShortNoticeDates = useMemo(() => {
    return selectedDates.some(d => d < minAdvanceDateStr);
  }, [selectedDates, minAdvanceDateStr]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!empId || selectedDates.length === 0) return;
    if (selectedDates.some((d) => findBlackout(blackouts, d))) return;
    
    if (hasShortNoticeDates) {
      if (obs.trim().length < 5) return; // Need justification
      if (!acceptedTerm) return; // Need acceptance
    }
    
    setSubmitting(true);
    try {
      await onSubmit(empId, selectedDates, obs, hasShortNoticeDates);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      {/* Employee selector */}
      <div className="space-y-1.5 flex flex-col">
        <Label>Profissional</Label>
        <Popover open={openCombobox} onOpenChange={setOpenCombobox}>
          <PopoverTrigger asChild>
            <Button
              variant="outline"
              role="combobox"
              aria-expanded={openCombobox}
              className="w-full justify-between h-11 font-normal bg-card hover:bg-card px-3"
            >
              {empId ? (
                <span className="truncate">{employees.find((e) => e.id === empId)?.name}</span>
              ) : (
                <span className="text-muted-foreground">Pesquisar ou selecionar profissional...</span>
              )}
              <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0" align="start">
            <Command
              filter={(val, q) => {
                const [empName, extra] = val.split(' || ');
                return scoreSearchQuery(q, empName, [extra]);
              }}
            >
              <CommandInput placeholder="Digite o nome do profissional..." />
              <CommandList 
                className="max-h-[350px] overflow-y-auto"
                onWheel={(e) => e.stopPropagation()}
                onTouchMove={(e) => e.stopPropagation()}
              >
                <CommandEmpty>Nenhum profissional encontrado.</CommandEmpty>
                <CommandGroup className="p-2">
                  {employees.map((e) => {
                    const unit = getUnitName(e.unit_id);
                    const cat = getCategoryName(e.category_id);
                    const catColor = getCategoryColor(e.category_id);
                    const initials = e.name.split(' ').slice(0, 2).map(w => w[0]).join('').toUpperCase();
                    const empBal = getBalance(e.id);
                    const empBalFmt = empBal % 1 === 0 ? empBal : empBal.toFixed(1).replace('.', ',');
                    return (
                      <CommandItem
                        key={e.id}
                        value={`${e.name} || ${cat} ${unit} || ${e.id}`}
                        onSelect={() => {
                          const nextBal = getBalance(e.id);
                          if (!empId && initialDates.length > 0) {
                            setSelectedDates(
                              initialDates
                                .filter((d) => !findBlackout(blackouts, d))
                                .slice(0, Math.max(0, Math.floor(nextBal)))
                            );
                          } else {
                            setSelectedDates([]);
                          }
                          setEmpId(e.id);
                          setOpenCombobox(false);
                        }}
                        style={{
                          '--cat-color': catColor,
                          '--cat-bg': `${catColor}25`,
                        } as React.CSSProperties}
                        className={cn(
                          "mb-1.5 last:mb-0 relative flex items-center gap-3 p-3 rounded-xl cursor-pointer transition-all hover:bg-[var(--cat-bg)] data-[selected=true]:bg-[var(--cat-bg)] bg-transparent touch-pan-y"
                        )}
                      >
                        {/* Avatar */}
                        <div 
                          className="w-11 h-11 rounded-full flex items-center justify-center shrink-0 font-medium text-sm border-2 bg-background/50" 
                          style={{ borderColor: catColor, color: catColor }}
                        >
                          {initials}
                        </div>

                        <div className="flex flex-col flex-1 min-w-0">
                          <div className="font-medium text-[14px] leading-snug text-foreground break-words pr-6">
                            {e.name}
                          </div>
                          <div className="flex flex-wrap gap-x-3 gap-y-1 text-[12px] text-foreground/80 mt-1">
                            {cat && (
                              <span className="flex items-center gap-1.5 whitespace-nowrap">
                                <div className="w-2 h-2 rounded-full" style={{ backgroundColor: catColor }} />
                                <span className="font-medium" style={{ color: catColor }}>{cat}</span>
                              </span>
                            )}
                            {unit && (
                              <span className="flex items-center gap-1 whitespace-nowrap text-muted-foreground">
                                <MapPin size={12} /> {unit}
                              </span>
                            )}
                            <span
                              className={cn(
                                'whitespace-nowrap font-semibold',
                                empBal >= 1 ? 'text-emerald-600 dark:text-emerald-400' : 'text-muted-foreground'
                              )}
                            >
                              • Saldo: {empBalFmt}
                            </span>
                          </div>
                        </div>
                        {/* Check icon if selected */}
                        {empId === e.id && (
                          <div className="absolute right-4 rounded-full p-1" style={{ color: catColor }}>
                            <Check className="h-5 w-5" strokeWidth={2.5} />
                          </div>
                        )}
                      </CommandItem>
                    );
                  })}
                </CommandGroup>
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>
      </div>

      {/* Employee profile card — shown after selection */}
      {empId && (() => {
        const emp = employees.find(e => e.id === empId);
        if (!emp) return null;
        const cat = getCategoryName(emp.category_id);
        const unit = getUnitName(emp.unit_id);
        const catColor = getCategoryColor(emp.category_id);
        const initials = emp.name.split(' ').slice(0, 2).map(w => w[0]).join('').toUpperCase();
        return (
          <div className="space-y-2">
            <div 
              className="flex items-start gap-3 rounded-xl p-3 transition-colors"
              style={{ backgroundColor: `${catColor}15` }}
            >
              {/* Avatar */}
              <div 
                className="w-10 h-10 rounded-full flex items-center justify-center shrink-0 font-bold text-sm bg-background/60 border"
                style={{ borderColor: catColor, color: catColor }}
              >
                {initials}
              </div>
              <div className="flex-1 min-w-0">
                <p className="font-semibold text-sm truncate">{emp.name}</p>
                <div className="flex flex-wrap gap-1.5 mt-1">
                  {cat && (
                    <span 
                      className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full font-medium border bg-background/50"
                      style={{ borderColor: catColor, color: catColor }}
                    >
                      <Tag size={10} /> {cat}
                    </span>
                  )}
                  {unit && (
                    <span className="inline-flex items-center gap-1 text-[11px] bg-background/50 text-muted-foreground px-2 py-0.5 rounded-full border border-border font-medium">
                      <MapPin size={10} /> {unit}
                    </span>
                  )}
                </div>
              </div>
              {/* Stats */}
              <div className="flex gap-3 shrink-0 text-center items-center h-10">
                <div className="flex flex-col items-center justify-center h-full">
                  <span className={cn('text-base font-bold leading-none', balance >= 1 ? 'text-emerald-600' : balance < 0 ? 'text-destructive' : 'text-amber-600')}>
                    {balance % 1 === 0 ? balance : balance.toFixed(1)}
                  </span>
                  <span className="text-[10px] text-muted-foreground mt-0.5 whitespace-nowrap">saldo</span>
                </div>
              </div>
            </div>

            {maxSelectableDays <= 0 && (
              <div className="flex items-start gap-2 rounded-xl bg-amber-500/10 border border-amber-500/25 p-2.5 text-xs text-amber-800 dark:text-amber-300">
                <AlertTriangle size={14} className="shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                <span>
                  Este profissional está com <b>saldo insuficiente ({balance % 1 === 0 ? balance : balance.toFixed(1).replace('.', ',')})</b> para solicitar folga. É necessário ter ao menos <b>1 crédito</b> lançado em Escalas.
                </span>
              </div>
            )}
          </div>
        );
      })()}

      {/* Calendar date range picker */}
      <div className="space-y-2" data-vaul-no-drag>
        <Label>Período da folga</Label>
        <p className="text-xs text-muted-foreground">
          {!empId
            ? 'Selecione o profissional acima e depois clique nos dias desejados.'
            : maxSelectableDays <= 0
              ? 'Sem saldo disponível para selecionar dias.'
              : 'Clique nos dias desejados. Clique novamente para desmarcar.'}
          {selectedDates.length > 0 && <span className="block mt-1 font-medium">{selectedDates.length} dia(s) selecionado(s)</span>}
        </p>

        <div className="bg-muted/30 rounded-xl p-3 border border-border" data-vaul-no-drag>
          <div className="flex items-center justify-between mb-3">
            <Button type="button" variant="ghost" size="icon" className="h-7 w-7" onClick={() => setCurrentDate(new Date(year, month - 1, 1))}>
              <ChevronLeft size={14} />
            </Button>
            <span className="text-sm font-semibold capitalize">{monthLabel}</span>
            <Button type="button" variant="ghost" size="icon" className="h-7 w-7" onClick={() => setCurrentDate(new Date(year, month + 1, 1))}>
              <ChevronRight size={14} />
            </Button>
          </div>

          <div className="calendar-grid grid grid-cols-7 gap-1" data-vaul-no-drag>
            {weekDays.map(d => (
              <div key={d} className="text-center text-[10px] font-semibold text-muted-foreground py-1">{d}</div>
            ))}
            {calendarDays.map((day, i) => {
              if (day === null) return <div key={`e-${i}`} />;
              const dateStr = getDateStr(day);
              const blocked = findBlackout(blackouts, dateStr);
              const isSelected = selectedDates.includes(dateStr);
              const pastDay = isPast(day);
              const shortNotice = !pastDay && isUnderMinAdvance(day);
              if (blocked) {
                return (
                  <button
                    key={day}
                    type="button"
                    aria-disabled="true"
                    onClick={() => handleDayClick(day)}
                    className="h-9 rounded-md text-sm font-medium relative cursor-not-allowed bg-rose-500/10 text-rose-400 dark:text-rose-500/70 line-through border border-rose-500/20"
                    title={`${day} — bloqueado: ${blocked.reason}`}
                  >
                    {day}
                  </button>
                );
              }
              return (
                <button
                  key={day}
                  type="button"
                  onClick={() => handleDayClick(day)}
                  className={cn(
                    'h-9 rounded-md text-sm font-medium transition-all relative',
                    isSelected && 'bg-primary text-primary-foreground shadow-sm font-bold',
                    !isSelected && pastDay && 'text-foreground/75 bg-muted/40 hover:bg-muted font-normal',
                    !isSelected && !pastDay && shortNotice && 'text-amber-700 dark:text-amber-400 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/20',
                    !isSelected && !pastDay && !shortNotice && 'hover:bg-muted text-foreground',
                    !isSelected && isToday(day) && 'ring-2 ring-primary/80 font-bold',
                  )}
                  title={pastDay ? `${day} (Data retroativa)` : isToday(day) ? `${day} (Hoje)` : undefined}
                >
                  {day}
                </button>
              );
            })}
          </div>
          {monthBlackouts.length > 0 && (
            <div className="mt-3 flex items-start gap-2 rounded-lg bg-rose-500/10 border border-rose-500/20 p-2 text-[11px] text-rose-700 dark:text-rose-300">
              <Lock size={13} className="shrink-0 mt-0.5" />
              <span>
                {monthBlackouts.map(b => `${b.reason} (${new Date(b.start_date + 'T12:00:00').toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} a ${new Date(b.end_date + 'T12:00:00').toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })})`).join(' · ')}
                {' '}— folgas indisponíveis nesses dias.
              </span>
            </div>
          )}
        </div>

        {selectedDates.length > 0 && (
          <div className="space-y-3 pt-1">
            <div className="flex flex-wrap gap-1.5 items-center">
              <Badge variant="outline" className="text-xs">
                {selectedDates.slice(0, 3).map(d => new Date(d + 'T12:00:00').toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })).join(', ')}
                {selectedDates.length > 3 && ` + ${selectedDates.length - 3} dia(s)`}
              </Badge>
              <Badge variant="secondary" className="text-xs">{selectedDates.length} dia(s)</Badge>
              {hasRetroactiveDates && (
                <Badge variant="outline" className="text-xs bg-purple-500/10 text-purple-700 dark:text-purple-300 border-purple-500/30">
                  Retroativo
                </Badge>
              )}
              <Button type="button" variant="ghost" size="sm" className="h-5 text-[10px] text-destructive hover:bg-destructive/10" onClick={() => setSelectedDates([])}>
                Limpar
              </Button>
            </div>

            {hasRetroactiveDates ? (
              <div className="flex items-start gap-3 p-3 rounded-xl bg-purple-500/10 border border-purple-500/20 text-foreground">
                <div className="p-1 rounded-lg bg-purple-500/20 text-purple-700 dark:text-purple-400 shrink-0 mt-0.5">
                  <AlertTriangle size={15} />
                </div>
                <div className="space-y-0.5">
                  <p className="text-xs font-semibold text-purple-900 dark:text-purple-200">
                    Solicitação Retroativa (dias já decorridos)
                  </p>
                  <p className="text-[11px] text-muted-foreground leading-relaxed">
                    Você selecionou data(s) anteriores a hoje. Este pedido será registrado como retroativo e encaminhado com a justificativa para a coordenação.
                  </p>
                </div>
              </div>
            ) : hasShortNoticeDates ? (
              <div className="flex items-start gap-3 p-3 rounded-xl bg-amber-500/10 border border-amber-500/20 text-foreground">
                <div className="p-1 rounded-lg bg-amber-500/20 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5">
                  <AlertTriangle size={15} />
                </div>
                <div className="space-y-0.5">
                  <p className="text-xs font-semibold text-amber-900 dark:text-amber-200">
                    Solicitação com prazo reduzido (&lt; 7 dias)
                  </p>
                  <p className="text-[11px] text-muted-foreground leading-relaxed">
                    Este pedido será encaminhado para análise da coordenação com a justificativa informada abaixo.
                  </p>
                </div>
              </div>
            ) : null}
          </div>
        )}
      </div>

      {/* Observations / Justification */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <Label className={cn("text-xs font-medium", hasShortNoticeDates && "text-foreground font-semibold")}>
            {hasRetroactiveDates 
              ? 'Motivo / Justificativa da folga retroativa' 
              : hasShortNoticeDates 
                ? 'Motivo da solicitação' 
                : 'Observações'}
          </Label>
          {hasShortNoticeDates ? (
            <span className={cn(
              "text-[10px] font-medium px-2 py-0.5 rounded-md",
              hasRetroactiveDates 
                ? "text-purple-700 dark:text-purple-400 bg-purple-500/10 border border-purple-500/20"
                : "text-amber-700 dark:text-amber-400 bg-amber-500/10 border border-amber-500/20"
            )}>
              Obrigatório
            </span>
          ) : (
            <span className="text-[10px] text-muted-foreground">Opcional</span>
          )}
        </div>
        <Input 
          value={obs} 
          onChange={e => setObs(e.target.value)} 
          placeholder={hasRetroactiveDates ? "Ex: Folga usufruída com autorização prévia, atestado médico, ajuste..." : hasShortNoticeDates ? "Ex: Consulta médica, imprevisto pessoal..." : "Observações adicionais..."} 
          required={hasShortNoticeDates}
          minLength={hasShortNoticeDates ? 5 : undefined}
          className={cn(
            hasRetroactiveDates && !obs.trim() && 'border-purple-500/50 focus-visible:ring-purple-500',
            !hasRetroactiveDates && hasShortNoticeDates && !obs.trim() && 'border-amber-500/50 focus-visible:ring-amber-500'
          )}
        />
        {hasShortNoticeDates && (
          <p className="text-[11px] text-muted-foreground">
            {hasRetroactiveDates 
              ? "Descreva o motivo da solicitação retroativa para fins de auditoria e coordenação."
              : "Descreva brevemente o motivo para a avaliação da coordenação."}
          </p>
        )}
      </div>

      {/* Short Notice / Retroactive Exception Checkbox */}
      {hasShortNoticeDates && (
        <label 
          htmlFor="terms" 
          className="flex items-start gap-3 p-3 rounded-xl bg-muted/40 hover:bg-muted/70 border border-border cursor-pointer transition-colors"
        >
          <Checkbox 
            id="terms" 
            checked={acceptedTerm} 
            onCheckedChange={(checked) => setAcceptedTerm(checked as boolean)}
            className="mt-0.5"
          />
          <span className="text-xs text-foreground/90 leading-relaxed select-none">
            {hasRetroactiveDates
              ? 'Estou ciente de que se trata de uma solicitação retroativa e confirmo o envio para avaliação e registro.'
              : 'Estou ciente do prazo reduzido e confirmo o envio para avaliação da coordenação.'}
          </span>
        </label>
      )}

      {/* Submit */}
      <div className="flex gap-2 pt-2">
        <Button type="button" variant="outline" className="flex-1" onClick={onCancel}>Cancelar</Button>
        <Button 
          type="submit" 
          className="flex-1" 
          disabled={
            !empId ||
            selectedDates.length === 0 ||
            selectedDates.some((d) => findBlackout(blackouts, d)) ||
            submitting ||
            (hasShortNoticeDates && (!acceptedTerm || obs.trim().length < 5))
          }
        >
          {submitting ? 'Enviando...' : `Solicitar ${selectedDates.length} dia(s)`}
        </Button>
      </div>
    </form>
  );
}
