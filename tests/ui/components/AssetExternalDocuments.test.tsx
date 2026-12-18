import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { AssetExternalDocuments } from '@/components/external-documents/AssetExternalDocuments';
import { httpExternalDocumentsAdapter } from '@/lib/client/external-documents';
import type { ExternalDocument } from '@/types/external-documents';

const access = vi.hoisted(() => ({ accessLevel: 4, isLoading: false }));
vi.mock('@/lib/hooks/useModuleAccessLevel', () => ({ useModuleAccessLevel: () => access }));
const assetId = '22222222-2222-4222-8222-222222222222';

beforeEach(() => {
  access.accessLevel = 4;
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ documents: [] })));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('keeps the file picker and drop area away from readers', async () => {
  access.accessLevel = 3;
  render(<AssetExternalDocuments assetId={assetId} assetType="van" />);
  await screen.findByText(/No linked/);
  expect(screen.queryByText('Squires QuickDrop')).toBeNull();
});

it('links each file, skips in-flight duplicates and retries only failed uploads', async () => {
  const create = vi.spyOn(httpExternalDocumentsAdapter, 'create')
    .mockRejectedValueOnce(new Error('Temporary error'))
    .mockImplementation(async ({ metadata }) => ({ ...metadata, id: metadata.title } as ExternalDocument));
  const pdf = await PDFDocument.create();
  pdf.addPage();
  const bytes = new Uint8Array(await pdf.save());
  const first = new File([bytes], 'Service report.pdf');
  const second = new File([bytes], 'Invoice.pdf');
  const { container } = render(<AssetExternalDocuments assetId={assetId} assetType="plant" />);
  const drop = await screen.findByRole('button', { name: /Squires QuickDrop/ });
  fireEvent.drop(drop, { dataTransfer: { files: [] } });
  expect(screen.getByText(/Save the attachment/)).toBeTruthy();
  fireEvent.drop(drop, { dataTransfer: { files: [first, first, second] } });
  await screen.findByText(/Temporary error/);
  await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
  fireEvent.click(screen.getByText('Retry'));
  await screen.findByRole('link', { name: 'Service report' });
  await screen.findByRole('link', { name: 'Invoice' });
  expect(create).toHaveBeenCalledTimes(3);
  expect(create.mock.calls[0][0].metadata).toMatchObject({
    category: 'QuickDrop', plant_id: assetId, shared_with: [], source_files: ['Service report.pdf'],
  });
  fireEvent.change(container.querySelector('input')!, { target: { files: [new File(['bad'], 'Bad.pdf')] } });
  await screen.findByText(/not a PDF/);
  expect(create).toHaveBeenCalledTimes(3);
});
