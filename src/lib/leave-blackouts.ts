/**
 * Utilitários e tipos para períodos bloqueados de folga (recesso).
 */

export interface BlackoutPeriod {
  id: string;
  start_date: string;
  end_date: string;
  reason: string;
  active: boolean;
}

export interface BlackoutLeaveReq {
  id: string;
  employee_id: string;
  status: string;
  leave_dates: string[];
  days_requested: number;
}

/**
 * Retorna a data local no formato YYYY-MM-DD (evita deslocamento UTC após as 21h no Brasil).
 */
export function getLocalTodayStr(refDate: Date = new Date()): string {
  const year = refDate.getFullYear();
  const month = String(refDate.getMonth() + 1).padStart(2, '0');
  const day = String(refDate.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Retorna o primeiro período bloqueado ativo que contém a data (YYYY-MM-DD), ou null.
 */
export function findBlackout(periods: BlackoutPeriod[], date: string): BlackoutPeriod | null {
  return periods.find((p) => p.active && date >= p.start_date && date <= p.end_date) ?? null;
}

/**
 * Retorna todas as datas da lista que colidem com algum período bloqueado ativo.
 */
export function findConflictingDates(
  periods: BlackoutPeriod[],
  dates: string[]
): { date: string; period: BlackoutPeriod }[] {
  const conflicts: { date: string; period: BlackoutPeriod }[] = [];
  for (const date of dates) {
    const period = findBlackout(periods, date);
    if (period) {
      conflicts.push({ date, period });
    }
  }
  return conflicts;
}

/**
 * Separa as datas solicitadas entre:
 * - shortNotice: datas dentro da janela de 7 dias contando hoje (< hoje + 7), incluindo retroativas
 * - regular: datas a partir de hoje + 7 (pedido normal)
 */
export function splitLeaveDatesByAdvance(
  dates: string[],
  refDate: Date = new Date()
): { shortNotice: string[]; regular: string[]; minAdvanceDateStr: string } {
  const minAdvanceDate = new Date(refDate);
  minAdvanceDate.setDate(minAdvanceDate.getDate() + 7);
  const minAdvanceDateStr = getLocalTodayStr(minAdvanceDate);
  const sorted = [...dates].sort();
  return {
    shortNotice: sorted.filter((d) => d < minAdvanceDateStr),
    regular: sorted.filter((d) => d >= minAdvanceDateStr),
    minAdvanceDateStr,
  };
}

