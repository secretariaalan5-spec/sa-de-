-- Garante que os 7 dias contando a partir de hoje (ex.: 04 a 10 = 7 dias) exijam justificativa (is_short_notice),
-- liberando normalmente a partir de hoje + 7 dias (ex.: dia 11), sincronizado no fuso America/Fortaleza (UTC-3).
CREATE OR REPLACE FUNCTION public.check_leave_request_conflicts()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  conflict_date date;
  min_date date;
  early_date date;
BEGIN
  -- Enforce minimum 7 days window (today..today+6 require justification; today+7 onwards is normal) ONLY on INSERT
  -- On UPDATE (approval/denial by admin), skip this check
  IF TG_OP = 'INSERT' AND NEW.is_short_notice IS NOT TRUE THEN
    min_date := (now() AT TIME ZONE 'America/Fortaleza')::date + INTERVAL '7 days';

    SELECT unnest INTO early_date
    FROM unnest(NEW.leave_dates)
    WHERE unnest < min_date
    LIMIT 1;

    IF early_date IS NOT NULL THEN
      RAISE EXCEPTION 'Antecedência mínima de 7 dias. A data % é muito próxima (mínimo sem justificativa: %).',
        to_char(early_date, 'DD/MM/YYYY'), to_char(min_date, 'DD/MM/YYYY');
    END IF;
  END IF;

  -- Check contra schedules
  SELECT date INTO conflict_date
  FROM public.schedules
  WHERE employee_id = NEW.employee_id AND date = ANY(NEW.leave_dates)
  LIMIT 1;

  IF conflict_date IS NOT NULL THEN
    RAISE EXCEPTION 'Conflito bloqueado: O profissional já possui escala no dia %.', conflict_date;
  END IF;

  -- Check contra outras folgas aprovadas ou pendentes
  IF NEW.status IN ('pending', 'approved') THEN
    SELECT unnest(leave_dates) INTO conflict_date
    FROM public.leave_requests
    WHERE employee_id = NEW.employee_id
      AND status IN ('pending', 'approved')
      AND id <> NEW.id
      AND leave_dates && NEW.leave_dates
    LIMIT 1;

    IF conflict_date IS NOT NULL THEN
      RAISE EXCEPTION 'Sobreposição bloqueada: O dia % já está reservado em outro pedido de folga.', conflict_date;
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;
