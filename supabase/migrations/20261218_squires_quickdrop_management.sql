-- finalise-phase: predeploy
-- NULL denotes a regular document. Classification is independent of origin.
ALTER TABLE public.external_documents
  ADD COLUMN quickdrop_everyone boolean,
  ADD COLUMN quickdrop_deleted boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT external_documents_quickdrop_origin CHECK (
    quickdrop_everyone IS NOT NULL OR (category <> 'QuickDrop' AND NOT quickdrop_deleted)
  ) NOT VALID;

UPDATE public.external_documents SET quickdrop_everyone = true WHERE category = 'QuickDrop';
ALTER TABLE public.external_documents VALIDATE CONSTRAINT external_documents_quickdrop_origin;

-- Keep uploads from the previous deployment compatible during rollout.
CREATE FUNCTION public.external_documents_init_quickdrop() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.category = 'QuickDrop' THEN NEW.quickdrop_everyone := true; END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.external_documents_init_quickdrop() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER external_documents_init_quickdrop BEFORE INSERT ON public.external_documents
  FOR EACH ROW EXECUTE FUNCTION public.external_documents_init_quickdrop();

ALTER POLICY external_documents_select_authorized ON public.external_documents
  USING (
    NOT quickdrop_deleted AND (
      public.external_documents_can_read(shared_with, is_archived)
      OR (
        NOT is_archived AND public.external_documents_actor_access_level() >= 1
        AND (quickdrop_everyone OR (quickdrop_everyone IS NOT NULL AND uploaded_by = auth.uid()
          AND public.view_as_role_id() IS NULL AND public.view_as_team_id() IS NULL))
      )
    )
  );
