import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import {
  BlackoutPeriod,
  BlackoutLeaveReq,
  findBlackout,
  findConflictingDates,
  getLocalTodayStr,
  splitLeaveDatesByAdvance,
} from '@/lib/leave-blackouts';
import LeaveRequestForm from '@/components/leave/LeaveRequestForm';
import LeaveCalendarView from '@/components/leave/LeaveCalendarView';
import BlackoutPeriodsDialog from '@/components/leave/BlackoutPeriodsDialog';
import {
  getReadableCategoryColor,
  getCategoryChipStyle,
  normalizeSearchText,
  matchesSearchQuery,
  scoreSearchQuery,
} from '@/lib/utils';

// Polyfills necessários para Radix UI / cmdk em jsdom
beforeEach(() => {
  if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
  if (!HTMLElement.prototype.scrollIntoView) {
    HTMLElement.prototype.scrollIntoView = () => {};
  }
  if (!HTMLElement.prototype.hasPointerCapture) {
    HTMLElement.prototype.hasPointerCapture = () => false;
  }
  if (!HTMLElement.prototype.releasePointerCapture) {
    HTMLElement.prototype.releasePointerCapture = () => {};
  }
});

// Mock simples do cliente Supabase usado pelo BlackoutPeriodsDialog
vi.mock('@/integrations/supabase/untyped-client', () => ({
  supabase: {
    from: () => ({
      insert: async () => ({ error: null }),
      update: () => ({ eq: async () => ({ error: null }) }),
      delete: () => ({ eq: async () => ({ error: null }) }),
    }),
  },
}));

const samplePeriods: BlackoutPeriod[] = [
  {
    id: 'b-recesso',
    start_date: '2026-12-20',
    end_date: '2026-12-31',
    reason: 'Recesso de Final de Ano',
    active: true,
  },
  {
    id: 'b-inativo',
    start_date: '2026-12-10',
    end_date: '2026-12-12',
    reason: 'Bloqueio Desativado',
    active: false,
  },
];

const employees = [
  { id: 'emp-1', name: 'MARIA SUELI DE OLIVEIRA', category_id: 'cat-1', unit_id: 'unit-1' },
  { id: 'emp-2', name: 'MARIA JOSE DA SILVA', category_id: 'cat-2', unit_id: 'unit-2' },
];

const categories = [
  { id: 'cat-1', name: 'Enfermeiro', color: '#2563eb' },
  { id: 'cat-2', name: 'Técnico', color: '#16a34a' },
];

const units = [
  { id: 'unit-1', name: 'BRASILIA' },
  { id: 'unit-2', name: 'BOA ESPERANÇA 2' },
];

describe('Utilitários leave-blackouts', () => {
  it('getLocalTodayStr formata YYYY-MM-DD no fuso local sem deslocamento UTC', () => {
    const lateNight = new Date(2026, 11, 20, 23, 45, 0);
    expect(getLocalTodayStr(lateNight)).toBe('2026-12-20');
  });

  it('findBlackout respeita limites de início/fim e ignora períodos inativos', () => {
    expect(findBlackout(samplePeriods, '2026-12-19')).toBeNull();
    expect(findBlackout(samplePeriods, '2026-12-20')?.id).toBe('b-recesso');
    expect(findBlackout(samplePeriods, '2026-12-25')?.id).toBe('b-recesso');
    expect(findBlackout(samplePeriods, '2026-12-31')?.id).toBe('b-recesso');
    expect(findBlackout(samplePeriods, '2027-01-01')).toBeNull();
    expect(findBlackout(samplePeriods, '2026-12-11')).toBeNull();
  });

  it('findConflictingDates retorna apenas as datas em períodos ativos', () => {
    const conflicts = findConflictingDates(samplePeriods, [
      '2026-12-11',
      '2026-12-19',
      '2026-12-22',
      '2026-12-29',
    ]);
    expect(conflicts.map((c) => c.date)).toEqual(['2026-12-22', '2026-12-29']);
    expect(conflicts[0].period.reason).toBe('Recesso de Final de Ano');
  });

  it('splitLeaveDatesByAdvance separa automaticamente dias fora do prazo (< hoje + 7) e dias normais (>= hoje + 7)', () => {
    const ref = new Date(2026, 11, 4, 12, 0, 0); // 04/12/2026
    const result = splitLeaveDatesByAdvance(['2026-12-11', '2026-12-04', '2026-12-10'], ref);
    expect(result.minAdvanceDateStr).toBe('2026-12-11');
    expect(result.shortNotice).toEqual(['2026-12-04', '2026-12-10']);
    expect(result.regular).toEqual(['2026-12-11']);
  });
});

describe('LeaveRequestForm com períodos bloqueados', () => {
  it('desabilita dias dentro do bloqueio ativo, exibe motivo e permite clicar em dia livre', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);

    render(
      <LeaveRequestForm
        employees={employees}
        categories={categories}
        units={units}
        getBalance={() => 5}
        blackouts={samplePeriods}
        initialDates={['2026-12-15']}
        onSubmit={onSubmit}
        onCancel={() => {}}
      />
    );

    // Exibe aviso do período bloqueado no mês de dezembro/2026
    expect(screen.getByText(/Recesso de Final de Ano/i)).toBeInTheDocument();

    // Dias bloqueados (ex.: 20 e 25) devem estar marcados como aria-disabled no calendário
    const blocked20 = screen.getByRole('button', { name: '20' });
    const blocked25 = screen.getByRole('button', { name: '25' });
    expect(blocked20).toHaveAttribute('aria-disabled', 'true');
    expect(blocked25).toHaveAttribute('aria-disabled', 'true');
    expect(blocked20).toHaveAttribute('title', expect.stringContaining('Recesso de Final de Ano'));

    // Dia livre dentro de período inativo (11) deve permanecer clicável sem aria-disabled
    const free11 = screen.getByRole('button', { name: '11' });
    expect(free11).not.toHaveAttribute('aria-disabled');

    // Selecionar profissional no combobox para habilitar seleção e conferir contagem
    const combobox = screen.getByRole('combobox');
    fireEvent.click(combobox);
    const option = await screen.findByText('MARIA SUELI DE OLIVEIRA');
    fireEvent.click(option);

    // initialDates (15) preservado após selecionar profissional; clicar no dia 16 adiciona 1 dia
    const free16 = screen.getByRole('button', { name: '16' });
    fireEvent.click(free16);
    expect(screen.getByText(/2 dia\(s\) selecionado\(s\)/i)).toBeInTheDocument();

    // Tentar clicar no dia bloqueado 20 não muda a quantidade selecionada
    fireEvent.click(blocked20);
    expect(screen.getByText(/2 dia\(s\) selecionado\(s\)/i)).toBeInTheDocument();
  });

  it('abre o seletor ao clicar em um dia sem profissional escolhido e alerta quando saldo é zero', async () => {
    render(
      <LeaveRequestForm
        employees={employees}
        categories={categories}
        units={units}
        getBalance={(id) => (id === 'emp-1' ? 0 : 2)}
        blackouts={[]}
        onSubmit={vi.fn().mockResolvedValue(undefined)}
        onCancel={() => {}}
      />
    );

    // Clicar em um dia antes de selecionar profissional abre o combobox automaticamente
    const day15 = screen.getByRole('button', { name: '15' });
    fireEvent.click(day15);
    expect(await screen.findByPlaceholderText('Digite o nome do profissional...')).toBeInTheDocument();

    // Seleciona profissional com saldo 0 -> exibe alerta claro de saldo insuficiente
    fireEvent.click(await screen.findByText('MARIA SUELI DE OLIVEIRA'));
    expect(screen.getByText(/saldo insuficiente/i)).toBeInTheDocument();
  });

  it('janela de 7 dias contando hoje pede justificativa (hoje + 6 pede justificativa, hoje + 7 normal)', () => {
    const plus7 = new Date();
    plus7.setDate(plus7.getDate() + 7);
    const plus7Str = getLocalTodayStr(plus7);

    const plus6 = new Date();
    plus6.setDate(plus6.getDate() + 6);
    const plus6Str = getLocalTodayStr(plus6);

    const { rerender } = render(
      <LeaveRequestForm
        employees={employees}
        categories={categories}
        units={units}
        getBalance={() => 5}
        blackouts={[]}
        initialDates={[plus7Str]}
        onSubmit={vi.fn().mockResolvedValue(undefined)}
        onCancel={() => {}}
      />
    );

    // A partir do 8º dia (hoje + 7, ex.: dia 11 quando hoje é 04) é pedido normal sem justificativa
    expect(screen.queryByText(/Solicitação com prazo reduzido/i)).not.toBeInTheDocument();

    // O 7º dia contando hoje (hoje + 6, ex.: dia 10 quando hoje é 04) ainda exige justificativa
    rerender(
      <LeaveRequestForm
        employees={employees}
        categories={categories}
        units={units}
        getBalance={() => 5}
        blackouts={[]}
        initialDates={[plus6Str]}
        onSubmit={vi.fn().mockResolvedValue(undefined)}
        onCancel={() => {}}
      />
    );

    expect(screen.getByText(/Solicitação com prazo reduzido/i)).toBeInTheDocument();
  });
});

describe('LeaveCalendarView', () => {
  const calendarRequests: BlackoutLeaveReq[] = [
    {
      id: 'req-1',
      employee_id: 'emp-1',
      status: 'approved',
      leave_dates: ['2026-12-22'],
      days_requested: 1,
    },
    {
      id: 'req-2',
      employee_id: 'emp-2',
      status: 'pending',
      leave_dates: ['2026-12-22', '2026-12-29'],
      days_requested: 2,
    },
  ];

  it('renderiza folgas, aplica filtros, marca dias bloqueados e abre modal de detalhes do dia', async () => {
    render(
      <LeaveCalendarView
        requests={calendarRequests}
        employees={employees}
        categories={categories}
        units={units}
        periods={samplePeriods}
        canApprove={true}
        canRequest={true}
        getTotalCredits={() => 5}
        onApprove={vi.fn()}
        onReject={vi.fn()}
        onCancelApproved={vi.fn()}
        onRequestForDate={vi.fn()}
      />
    );

    // Garante que estamos visualizando Dezembro/2026 se o teste rodar no mês, ou navega até dez/2026
    if (!screen.queryByText(/dezembro de 2026/i)) {
      const nextBtn = screen.getByRole('button', { name: 'Próximo mês' });
      for (let i = 0; i < 12 && !screen.queryByText(/dezembro de 2026/i); i++) {
        fireEvent.click(nextBtn);
      }
    }

    // KPIs: 1 aprovada, 1 pendente e 12 dias bloqueados (20 a 31 de dezembro)
    const approvedLabel = screen.getByText('Aprovada no mês');
    const pendingLabel = screen.getByText('Pendente no mês');
    const blockedLabel = screen.getByText('Dias bloqueados');
    expect(approvedLabel.previousElementSibling).toHaveTextContent('1');
    expect(pendingLabel.previousElementSibling).toHaveTextContent('1');
    expect(blockedLabel.previousElementSibling).toHaveTextContent('12');
    expect(screen.getAllByLabelText('Bloqueado: Recesso de Final de Ano')).toHaveLength(12);

    // Nomes no calendário usam a cor da categoria (e não verde/amarelo fixos)
    const sueliChip = screen.getByTitle('MARIA SUELI DE OLIVEIRA');
    expect(sueliChip).not.toHaveClass('bg-emerald-500/15');
    expect(sueliChip).toHaveStyle({ color: '#2563eb' });
    expect(sueliChip.style.borderLeft).toContain('2px solid');

    const joseChips = screen.getAllByTitle('MARIA JOSE DA SILVA');
    expect(joseChips[0]).not.toHaveClass('bg-amber-500/15');
    expect(joseChips[0]).toHaveStyle({ color: '#16a34a' });
    expect(joseChips[0]).toHaveClass('border-dashed');

    // Dia 22 possui ambos os pedidos e é bloqueado; clicar no dia abre Dialog de detalhes
    const dayCells = screen.getAllByRole('button').filter((el) => el.textContent?.startsWith('22'));
    fireEvent.click(dayCells[0]);

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('MARIA SUELI DE OLIVEIRA')).toBeInTheDocument();
    expect(within(dialog).getByText('MARIA JOSE DA SILVA')).toBeInTheDocument();
    expect(within(dialog).getByText(/novas solicitações e aprovações estão bloqueadas neste dia/i)).toBeInTheDocument();

    // Botão Aprovar para a pendente dentro do recesso deve estar desabilitado
    const approveBtn = within(dialog).getByRole('button', { name: 'Aprovar' });
    expect(approveBtn).toBeDisabled();

    // Fechar modal e validar filtro por Unidade ("BRASILIA" -> 1 aprovada, 0 pendentes no mês)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Fechar' }));
    const unitTrigger = screen.getAllByRole('combobox')[0];
    fireEvent.click(unitTrigger);
    fireEvent.click(await screen.findByRole('option', { name: 'BRASILIA' }));

    await waitFor(() => {
      expect(screen.getByText('Pendentes no mês')).toBeInTheDocument();
    });
  });
});

describe('Utilitários de cor por categoria', () => {
  it('preserva cores escuras, escurece cores claras para contraste e aplica fallback em inválidas', () => {
    expect(getReadableCategoryColor('#6366f1')).toBe('#6366f1');
    expect(getReadableCategoryColor('#fa2500')).toBe('#fa2500');
    expect(getReadableCategoryColor('invalido')).toBe('#6366f1');

    // Cores claras reais do sistema devem ser escurecidas mantendo o matiz
    const cyan = getReadableCategoryColor('#64f2e1');
    const sky = getReadableCategoryColor('#64c7f2');
    const yellow = getReadableCategoryColor('#ccbe1e');
    expect(cyan).not.toBe('#64f2e1');
    expect(sky).not.toBe('#64c7f2');
    expect(yellow).not.toBe('#ccbe1e');

    // Estilo do chip usa fundo translúcido, borda esquerda original e texto legível
    const style = getCategoryChipStyle('#64f2e1');
    expect(style.backgroundColor).toBe('#64f2e120');
    expect(style.borderLeft).toBe('2px solid #64f2e1');
    expect(style.color).toBe(cyan);
  });
});

describe('Pesquisa inteligente de profissionais (sem acentos, palavras salteadas e relevância)', () => {
  it('encontra nomes com acento, espaços duplos, sobrenome salteado, unidade e telefone formatado', () => {
    expect(normalizeSearchText('  Antônia   Araújo  Custódio ')).toBe('antonia araujo custodio');

    // Sem acento + palavras salteadas
    expect(matchesSearchQuery('antonia custodio', 'Antônia Maria Rodrigues Custódio')).toBe(true);
    expect(matchesSearchQuery('maria sousa', 'Maria Aldenize Lima de Sousa')).toBe(true);

    // Combinando primeiro nome + unidade
    expect(matchesSearchQuery('sueli brasilia', 'MARIA SUELI DE OLIVEIRA', ['Enfermeiro', 'BRASILIA'])).toBe(true);

    // Telefone com máscara vs apenas dígitos
    expect(matchesSearchQuery('994062862', 'Maria Edinete', ['ACS', 'TATAJUBA', '(88) 9 9406-2862'])).toBe(true);

    // Prioriza quem começa com o termo pesquisado
    const startsScore = scoreSearchQuery('maria', 'Maria Sueli');
    const middleScore = scoreSearchQuery('maria', 'Ana Maria');
    expect(startsScore).toBeGreaterThan(middleScore);
  });

  it('filtra profissionais sem acento e por palavras salteadas dentro do combobox real (cmdk)', async () => {
    const customEmployees = [
      ...employees,
      { id: 'emp-3', name: 'Antônia Araújo Custódio', category_id: 'cat-1', unit_id: 'unit-1' },
    ];

    render(
      <LeaveRequestForm
        employees={customEmployees}
        categories={categories}
        units={units}
        getBalance={() => 5}
        blackouts={[]}
        onSubmit={vi.fn().mockResolvedValue(undefined)}
        onCancel={() => {}}
      />
    );

    fireEvent.click(screen.getByRole('combobox'));
    const searchInput = screen.getByPlaceholderText('Digite o nome do profissional...');

    // Digita sem acento e pulando o nome do meio ("antonia custodio")
    fireEvent.change(searchInput, { target: { value: 'antonia custodio' } });

    expect(await screen.findByText('Antônia Araújo Custódio')).toBeInTheDocument();
    expect(screen.queryByText('MARIA SUELI DE OLIVEIRA')).not.toBeInTheDocument();
  });
});

describe('BlackoutPeriodsDialog', () => {
  const reqs: BlackoutLeaveReq[] = [
    { id: 'r-apr', employee_id: 'emp-1', status: 'approved', leave_dates: ['2026-12-22'], days_requested: 1 },
    { id: 'r-pen', employee_id: 'emp-2', status: 'pending', leave_dates: ['2026-12-29'], days_requested: 1 },
    { id: 'r-inact', employee_id: 'emp-1', status: 'pending', leave_dates: ['2026-12-11'], days_requested: 1 },
    { id: 'r-canc', employee_id: 'emp-2', status: 'cancelled', leave_dates: ['2026-12-24'], days_requested: 1 },
  ];

  it('lista apenas conflitos pendentes/aprovados em períodos ativos e usa confirmação inline ao excluir', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm');

    render(
      <BlackoutPeriodsDialog
        open={true}
        onOpenChange={() => {}}
        teamId="team-1"
        periods={samplePeriods}
        requests={reqs}
        getEmployeeName={(id) => employees.find((e) => e.id === id)?.name ?? '—'}
        getEmployeeUnit={(id) => units.find((u) => u.id === employees.find((e) => e.id === id)?.unit_id)?.name ?? ''}
        onChanged={vi.fn()}
        onReject={vi.fn()}
        onCancelApproved={vi.fn()}
        busyId={null}
      />
    );

    // Conflitos exibidos: apenas MARIA SUELI (22/12) e MARIA JOSE (29/12), não 11/12 (inativo) nem 24/12 (cancelada)
    expect(screen.getByText('MARIA SUELI DE OLIVEIRA')).toBeInTheDocument();
    expect(screen.getByText('MARIA JOSE DA SILVA')).toBeInTheDocument();
    expect(screen.queryByText('11/12')).not.toBeInTheDocument();
    expect(screen.queryByText('24/12')).not.toBeInTheDocument();

    // Excluir período deve abrir confirmação inline sem window.confirm
    const deleteBtn = screen.getByRole('button', { name: 'Excluir bloqueio Recesso de Final de Ano' });
    fireEvent.click(deleteBtn);

    expect(confirmSpy).not.toHaveBeenCalled();
    expect(screen.getByText('Excluir este bloqueio?')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirmar' })).toBeInTheDocument();
    confirmSpy.mockRestore();
  });
});
