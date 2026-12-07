import { supabase } from '@/integrations/supabase/untyped-client';

export interface CreditRow {
  employee_id: string;
  amount: number;
}

/**
 * Busca todos os registros de leave_credits da equipe sem o corte padrão de 1.000 linhas do PostgREST.
 */
export async function fetchAllTeamCredits(teamId: string): Promise<CreditRow[]> {
  const all: CreditRow[] = [];
  const pageSize = 1000;
  let from = 0;

  while (true) {
    const { data, error } = await supabase
      .from('leave_credits')
      .select('employee_id, amount')
      .eq('team_id', teamId)
      .range(from, from + pageSize - 1);

    if (error || !data) break;
    all.push(...(data as CreditRow[]));
    if (data.length < pageSize) break;
    from += pageSize;
  }

  return all;
}
