/** @vitest-environment happy-dom */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { InspectionPhotoTiles } from '@/components/inspections/InspectionPhotoTiles';
import { afterEach, expect, it } from 'vitest';
import { getPlantDialogTitleDiagnostic } from '@/lib/utils/error-logger';

const warning = 'DialogContent requires a `DialogTitle` for accessibility.';
afterEach(() => { cleanup(); document.body.replaceChildren(); });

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

it('keeps photo previews labelled through closing and reopening', async () => {
  const photo = { id: 'one', inspection_id: 'demo', item_number: 1, day_of_week: 1,
    photo_url: '/photo.jpg', caption: 'Sample photo', created_at: '2026-12-01' };
  render(<InspectionPhotoTiles photos={[photo]} title="Item photos" />);
  for (let i = 0; i < 2; i++) {
    fireEvent.click(screen.getByRole('button', { name: 'Sample photo' }));
    const dialog = await screen.findByRole('dialog', { name: 'Item photos' });
    expect(getPlantDialogTitleDiagnostic(warning, '/plant-inspections/new', document)).toEqual([
      { dialog: 'photo-preview', titlePresent: true, titleInsideDialog: true },
    ]);
    fireEvent.keyDown(dialog, { key: 'Escape' });
    if (dialog.isConnected) expect(dialog.querySelector('h2')?.textContent).toBe('Item photos');
  }
});
