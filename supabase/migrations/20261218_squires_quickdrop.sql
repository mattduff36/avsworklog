-- finalise-phase: predeploy
-- Only QuickDrop uploads have a module-wide audience. Keep grants and the
-- existing reader and manager policy intact. No legacy rows are reclassified.
ALTER TABLE public.external_documents
  DROP CONSTRAINT external_documents_category_check,
  ADD CONSTRAINT external_documents_category_check CHECK (
    category IN ('Service record', 'Inspection report', 'Certificate', 'Warranty', 'Invoice', 'Other', 'QuickDrop')
  );

ALTER POLICY external_documents_select_authorized ON public.external_documents
  USING (
    public.external_documents_can_read(shared_with, is_archived)
    OR (
      category = 'QuickDrop' AND NOT is_archived
      AND public.external_documents_actor_access_level() >= 1
    )
  );
