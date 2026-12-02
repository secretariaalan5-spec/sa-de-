-- Períodos bloqueados para folga (ex.: recesso de final de ano)
CREATE TABLE IF NOT EXISTS public.leave_blackout_periods (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  start_date date NOT NULL,
  end_date date NOT NULL,
  reason text NOT NULL DEFAULT 'Período bloqueado',
  active boolean NOT NULL DEFAULT true,
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT leave_blackout_valid_range CHECK (end_date >= start_date)
);

CREATE INDEX IF NOT EXISTS idx_leave_blackout_team_dates
  ON public.leave_blackout_periods (team_id, start_date, end_date) WHERE active;

ALTER TABLE public.leave_blackout_periods ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Team members can read blackout periods" ON public.leave_blackout_periods;
CREATE POLICY "Team members can read blackout periods" ON public.leave_blackout_periods
  FOR SELECT USING (team_id = (SELECT public.user_team_id()));

DROP POLICY IF EXISTS "Admins can insert blackout periods" ON public.leave_blackout_periods;
CREATE POLICY "Admins can insert blackout periods" ON public.leave_blackout_periods
  FOR INSERT WITH CHECK (public.user_is('admin') AND team_id = (SELECT public.user_team_id()));

DROP POLICY IF EXISTS "Admins can update blackout periods" ON public.leave_blackout_periods;
CREATE POLICY "Admins can update blackout periods" ON public.leave_blackout_periods
  FOR UPDATE USING (public.user_is('admin') AND team_id = (SELECT public.user_team_id()))
  WITH CHECK (public.user_is('admin') AND team_id = (SELECT public.user_team_id()));

DROP POLICY IF EXISTS "Admins can delete blackout periods" ON public.leave_blackout_periods;
CREATE POLICY "Admins can delete blackout periods" ON public.leave_blackout_periods
  FOR DELETE USING (public.user_is('admin') AND team_id = (SELECT public.user_team_id()));

-- Trava no banco: impede criar/aprovar folga dentro de um período bloqueado ativo.
-- Negar e cancelar continuam permitidos.
CREATE OR REPLACE FUNCTION public.check_leave_blackout()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  blocked_date date;
  blocked_reason text;
BEGIN
  IF NEW.status NOT IN ('pending', 'approved') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE'
     AND NEW.leave_dates IS NOT DISTINCT FROM OLD.leave_dates
     AND NOT (NEW.status = 'approved' AND OLD.status IS DISTINCT FROM 'approved') THEN
    RETURN NEW;
  END IF;

  SELECT d, b.reason INTO blocked_date, blocked_reason
  FROM unnest(NEW.leave_dates) AS d
  JOIN public.leave_blackout_periods b
    ON b.team_id = NEW.team_id
   AND b.active
   AND d BETWEEN b.start_date AND b.end_date
  ORDER BY d
  LIMIT 1;

  IF blocked_date IS NOT NULL THEN
    RAISE EXCEPTION 'Data bloqueada: % está dentro do período "%". Folgas não são permitidas nesse período.',
      to_char(blocked_date, 'DD/MM/YYYY'), blocked_reason;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_check_leave_blackout ON public.leave_requests;
CREATE TRIGGER trg_check_leave_blackout
  BEFORE INSERT OR UPDATE ON public.leave_requests
  FOR EACH ROW EXECUTE FUNCTION public.check_leave_blackout();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'leave_blackout_periods'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.leave_blackout_periods;
  END IF;
END $$;
