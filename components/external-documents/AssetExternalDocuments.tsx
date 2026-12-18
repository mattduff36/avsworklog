'use client';

import { useEffect, useRef, useState } from 'react';
import { formatDateISO } from '@/lib/utils/date';
import { EXTERNAL_DOCUMENT_ACCEPT, EXTERNAL_DOCUMENT_LIMITS } from '@/types/external-documents';
import { cn } from '@/lib/utils/cn';
import Link from 'next/link';
import { FileText, ExternalLink, CloudUpload, Loader2 } from 'lucide-react';
import { useModuleAccessLevel } from '@/lib/hooks/useModuleAccessLevel';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';

interface LinkedDocument { id: string; title: string; category: string; document_date: string | null }

export function AssetExternalDocuments({ assetType, assetId }: { assetType: 'van' | 'plant' | 'hgv'; assetId: string }) {
  const { accessLevel, isLoading } = useModuleAccessLevel('external-documents');
  if (isLoading || accessLevel < 1) return null;
  return <LinkedDocuments canUpload={accessLevel >= 4} key={`${assetType}:${assetId}:${accessLevel}`} assetType={assetType} assetId={assetId} />;
}

function LinkedDocuments({ assetType, assetId, canUpload }: { canUpload: boolean; assetType: 'van' | 'plant' | 'hgv'; assetId: string }) {
  const [documents, setDocuments] = useState<LinkedDocument[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  // Limit concurrent PDF processing to two files per asset.
  const lanes = useRef([Promise.resolve(), Promise.resolve()]);
  const active = useRef(new Set<string>());
  const [pending, setPending] = useState(0);
  const [failures, setFailures] = useState<{ file: File; message: string }[]>([]);
  const [dragging, setDragging] = useState(false);
  const [notice, setNotice] = useState('');
  const filter = new URLSearchParams({ asset_type: assetType, asset_id: assetId }).toString();
  const href = `/external-documents?${filter}`;

  useEffect(() => {
    const controller = new AbortController();
    void fetch(`/api/external-documents?${filter}&page_size=10`, { signal: controller.signal, cache: 'no-store' })
      .then(async response => {
        if (!response.ok) throw new Error(response.status === 428
          ? 'Open External Documents to unlock access with your PIN.'
          : 'Unable to load external documents. Open the library to try again.');
        const data = await response.json() as { documents: LinkedDocument[] };
        if (!controller.signal.aborted) setDocuments(data.documents);
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Unable to load external documents.');
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [filter]);

  function enqueue(files: FileList | File[]) {
    setDragging(false);
    if (!files.length) {
      setNotice('No file received. Save the attachment to your device, then choose files.');
      return;
    }
    let skipped = 0;
    for (const file of files) {
      const key = JSON.stringify([file.name, file.size, file.lastModified]);
      if (active.current.has(key) || active.current.size >= EXTERNAL_DOCUMENT_LIMITS.maxSourceFiles) {
        skipped++;
        continue;
      }
      active.current.add(key);
      setPending(count => count + 1);
      const lane = lanes.current.shift()!;
      lanes.current.push(lane.then(async () => {
        const { httpExternalDocumentsAdapter, uploadExternalDocument } = await import('@/lib/client/external-documents');
        return uploadExternalDocument(httpExternalDocumentsAdapter, {
          title: file.name.replace(/\.(pdf|jpe?g|png)$/i, '').trim().slice(0, 200) || file.name,
          category: 'QuickDrop',
          external_company: 'Not specified',
          document_date: formatDateISO(new Date()),
          [`${assetType}_id`]: assetId,
          source_files: [file.name],
        }, [file]);
      }).then(saved => {
        setDocuments(items => [saved, ...items.filter(item => item.id !== saved.id)].slice(0, 10));
        setNotice(`${saved.title} added to External Documents.`);
      }).catch((cause: unknown) => {
        const message = cause instanceof Error && 'status' in cause && cause.status === 428
          ? 'Open the library to unlock access with your PIN, then retry.'
          : cause instanceof TypeError
            ? 'Upload unconfirmed. Check the library before retrying.'
            : cause instanceof Error ? cause.message : 'Upload failed. Please try again.';
        setFailures(items => [...items, { file, message }]);
      }).finally(() => {
        active.current.delete(key);
        setPending(count => count - 1);
      }));
    }
    setNotice(skipped ? `${skipped} skipped. Up to ${EXTERNAL_DOCUMENT_LIMITS.maxSourceFiles} files at once, with no repeats in progress.` : '');
  }

  const showDrop = canUpload && !loading && !error;
  return (
    <Card className={cn('mb-4 border-border', showDrop && 'grid lg:grid-cols-2')}>
      <div className="min-w-0">
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <CardTitle className="flex items-center gap-2 text-lg"><FileText className="h-5 w-5" />External Documents</CardTitle>
              <CardDescription>Third-party records linked to this asset. Document access follows the permissions matrix.</CardDescription>
            </div>
            <Button asChild variant="outline" size="sm"><Link href={href}>Open library<ExternalLink className="ml-2 h-4 w-4" /></Link></Button>
          </div>
        </CardHeader>
        <CardContent>
          {loading ? <p className="text-sm text-muted-foreground" role="status">Loading linked documents…</p>
            : error ? <p className="text-sm text-muted-foreground" role="alert">{error}</p>
            : documents.length === 0 ? <p className="text-sm text-muted-foreground">No linked external documents are available to you.</p>
            : <ul className="divide-y divide-border">{documents.map(document => (
              <li key={document.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                <Link className="break-all font-medium underline underline-offset-4 hover:text-primary" href={`${href}&document=${encodeURIComponent(document.id)}`}>{document.title}</Link>
                <span className="text-muted-foreground">{document.category}{document.document_date ? ` · ${document.document_date}` : ''}</span>
              </li>
            ))}</ul>}
        </CardContent>
      </div>
      {showDrop && (
        <CardContent className="min-w-0 space-y-2 text-sm lg:pt-6">
          <input hidden type="file" multiple accept={EXTERNAL_DOCUMENT_ACCEPT} ref={picker}
            onChange={event => {
              if (event.target.files?.length) enqueue(event.target.files);
              event.target.value = '';
            }} />
          <Button type="button" variant="outline"
            className={cn('h-auto min-h-36 w-full flex-col whitespace-normal border-dashed border-primary p-4 text-center', dragging && 'border-solid bg-primary/20')}
            onClick={() => picker.current?.click()}
            onDragOver={event => { event.preventDefault(); setDragging(true); }}
            onDragLeave={event => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false); }}
            onDrop={event => { event.preventDefault(); enqueue(event.dataTransfer.files); }}>
            <CloudUpload className="size-6 text-primary" aria-hidden />
            <span className="text-lg font-semibold">Squires QuickDrop</span>
            <span>{dragging ? 'Release to upload' : <>Drop files here or <span className="underline">choose files</span></>}</span>
            <span className="text-xs text-muted-foreground">PDF, JPEG or PNG · Shared with everyone with External Documents access</span>
          </Button>
          <div role="status" className="break-words">
            {pending > 0 && <span className="flex items-center gap-2"><Loader2 className="size-4 motion-safe:animate-spin" />Uploading {pending}…</span>}
            {notice}
          </div>
          {failures.map((failure, index) => {
            const dismiss = () => setFailures(items => items.filter(item => item !== failure));
            return (
              <div key={index} className="flex flex-wrap items-center gap-2">
                <span role="alert" className="min-w-0 flex-1 break-words text-destructive">{failure.file.name} · {failure.message}</span>
                <Button type="button" size="sm" variant="outline" onClick={() => { dismiss(); enqueue([failure.file]); }}>Retry</Button>
                <Button type="button" size="sm" variant="ghost" onClick={dismiss}>Dismiss</Button>
              </div>
            );
          })}
        </CardContent>
      )}
    </Card>
  );
}
