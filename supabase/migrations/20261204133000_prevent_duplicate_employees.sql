-- Normalização de nomes de profissionais (sem acentos para comparação, e padronização automática em MAIÚSCULO)
-- e bloqueio de cadastros duplicados entre profissionais ativos da mesma equipe.

CREATE OR REPLACE FUNCTION public.normalize_person_name(p_name text)
RETURNS text
LANGUAGE sql
IMMUTABLE
STRICT
SET search_path TO 'public'
AS $$
  SELECT lower(
    regexp_replace(
      trim(
        translate(
          p_name,
          'ÁÀÂÃÄáàâãäÉÈÊËéèêëÍÌÎÏíìîïÓÒÔÕÖóòôõöÚÙÛÜúùûüÇçÑñÝý',
          'AAAAAaaaaaEEEEeeeeIIIIiiiiOOOOOoooooUUUUuuuuCcNnYy'
        )
      ),
      '\s+',
      ' ',
      'g'
    )
  );
$$;

CREATE OR REPLACE FUNCTION public.format_person_name_upper(p_name text)
RETURNS text
LANGUAGE sql
IMMUTABLE
STRICT
SET search_path TO 'public'
AS $$
  SELECT upper(
    translate(
      regexp_replace(trim(p_name), '\s+', ' ', 'g'),
      'áàâãäéèêëíìîïóòôõöúùûüçñý',
      'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑÝ'
    )
  );
$$;

CREATE OR REPLACE FUNCTION public.prevent_duplicate_active_employee()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_norm text;
  v_existing_name text;
  v_unit_name text;
BEGIN
  IF NEW.name IS NOT NULL THEN
    NEW.name := public.format_person_name_upper(NEW.name);
  END IF;

  IF COALESCE(NEW.name, '') = '' THEN
    RAISE EXCEPTION 'O nome do profissional não pode estar vazio.';
  END IF;

  IF NEW.active IS TRUE THEN
    v_norm := public.normalize_person_name(NEW.name);

    SELECT e.name, COALESCE(u.name, 'Sem unidade')
      INTO v_existing_name, v_unit_name
    FROM public.employees e
    LEFT JOIN public.units u ON u.id = e.unit_id
    WHERE e.team_id = NEW.team_id
      AND e.active IS TRUE
      AND e.id IS DISTINCT FROM NEW.id
      AND public.normalize_person_name(e.name) = v_norm
    LIMIT 1;

    IF v_existing_name IS NOT NULL THEN
      RAISE EXCEPTION 'Profissional já cadastrado: "%" já está ativo no sistema (Unidade: %).',
        v_existing_name, v_unit_name;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_duplicate_employee ON public.employees;
CREATE TRIGGER trg_prevent_duplicate_employee
  BEFORE INSERT OR UPDATE ON public.employees
  FOR EACH ROW EXECUTE FUNCTION public.prevent_duplicate_active_employee();

CREATE UNIQUE INDEX IF NOT EXISTS idx_employees_unique_active_norm_name
  ON public.employees (team_id, public.normalize_person_name(name))
  WHERE active = true;

-- Padroniza todos os profissionais ativos atuais em MAIÚSCULO e sem espaços duplos
UPDATE public.employees
SET name = public.format_person_name_upper(name)
WHERE active = true
  AND name IS DISTINCT FROM public.format_person_name_upper(name);
