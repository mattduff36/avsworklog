/** @vitest-environment happy-dom */
import { afterEach, expect, it } from 'vitest';
import { getPlantDialogTitleDiagnostic } from '@/lib/utils/error-logger';

const warning = 'DialogContent requires a `DialogTitle` for accessibility.';
afterEach(() => document.body.replaceChildren());

it('identifies missing, detached and correctly associated titles without recording form content', () => {
  document.body.innerHTML = '<div role="dialog" data-check-dialog="job-code" aria-labelledby="missing"></div>'
    + '<div role="dialog" data-check-dialog="signature" aria-labelledby="foreign"></div><h2 id="foreign">private text</h2>'
    + '<div role="alertdialog" data-check-dialog="private input" aria-labelledby="inside"><h2 id="inside">more private text</h2></div>';
  expect(getPlantDialogTitleDiagnostic(warning, '/plant-inspections/new', document)).toEqual([
    { dialog: 'job-code', titlePresent: false, titleInsideDialog: false },
    { dialog: 'signature', titlePresent: true, titleInsideDialog: false },
    { dialog: 'unknown', titlePresent: true, titleInsideDialog: true },
  ]);
  expect(getPlantDialogTitleDiagnostic(warning, '/other', document)).toBeUndefined();
  expect(getPlantDialogTitleDiagnostic('Other error', '/plant-inspections/new', document)).toBeUndefined();
});
