/** @vitest-environment happy-dom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import NewHgvInspectionPage from '@/app/(dashboard)/hgv-inspections/new/page';
import { requestHgvInspectionSave } from '@/lib/client/hgv-inspection-save';

const auth = {user:{id:'driver'},loading:false,isAdmin:false};
const router = {push: vi.fn(), replace: vi.fn()};
let query: URLSearchParams;
let matchingDraft = false;
let failedReads = 0;
let failDraftItems = false;
let pendingLookup: Promise<{data:null}> | undefined;
let outstanding: (url: string) => Promise<Response>;
const photos = {photoMap:{}, photos:[], refresh:vi.fn(), loading:false, error:null};
const assets = [
  {id:'tractor',reg_number:'TRACTOR',nickname:null,current_mileage:100,classification:'artic'},
  {id:'rigid',reg_number:'RIGID',nickname:null,current_mileage:100,classification:'rigid'},
  {id:'second',reg_number:'T2',nickname:'Second trailer',current_mileage:null,classification:'trailer'},
  {id:'trailer',reg_number:'C517773',nickname:'Nooteboom',current_mileage:null,classification:'trailer'},
];

vi.mock('next/navigation', () => ({useRouter: () => router, useSearchParams: () => query}));
vi.mock('@/lib/hooks/useAuth', () => ({useAuth: () => auth}));
vi.mock('@/lib/hooks/usePermissionCheck', () => ({usePermissionCheck: () => ({loading:false,hasPermission:true})}));
vi.mock('@/components/layout/tablet-mode-context', () => ({useTabletMode: () => ({tabletModeEnabled:true})}));
vi.mock('@/lib/hooks/useInspectionPhotos', () => ({useInspectionPhotos: (id: string) => id === 'saved' && matchingDraft ? {...photos, photos:[{id:'photo',item_number:23,day_of_week:7}]} : photos}));
vi.mock('@/lib/client/hgv-inspection-save', () => ({requestHgvInspectionSave: vi.fn(),isHgvSubmittedConflictError: () => false}));
vi.mock('@/lib/supabase/client', () => ({createClient: () => ({from: (table: string) => {
  if (table === 'inspection_items') return {select: () => ({eq: async () => failDraftItems ? {data:null,error:{message:'Failed'}} : {
    data:[{item_number:23,item_description:'Brake Hoses',status:'ok',comments:'Existing trailer note'}]
  }})};
  const filters = new Map<string, string>();
  const builder = {
    select: () => builder, eq: (key: string, value: string) => { filters.set(key,value); return builder; },
    order: () => builder, limit: () => builder,
    maybeSingle: async () => {
      if (filters.get('id') === 'pending' && pendingLookup) return pendingLookup;
      if (filters.get('id') === 'saved') return {data:{
        id:'saved',user_id:'driver',hgv_id:'tractor',inspection_date:'2026-11-01',current_mileage:100,record_kind:'full_check',trailer_kind:'fleet',trailer_hgv_id:'trailer'
      }};
      if (filters.get('status') === 'draft' && failedReads > 0) {
        failedReads--;
        return { data: null, status: 0, error: { message: 'TypeError: Failed to fetch' } };
      }
      const matches = matchingDraft && filters.get('hgv_id') === 'tractor' && filters.get('user_id') === 'driver' &&
        filters.get('inspection_date') === '2026-11-01' && filters.get('status') === 'draft' && filters.get('record_kind') === 'full_check';
      return {data: matches ? {id:'saved',status:'draft'} : null};
    }
  };
  return builder;
}})}));

beforeEach(() => {
  auth.isAdmin = false;
  matchingDraft = false;
  failedReads = 0;
  failDraftItems = false;
  pendingLookup = undefined;
  outstanding = async () => Response.json({lockedItems:[],trailerWarnings:[]});
  Element.prototype.scrollIntoView = vi.fn();
  vi.mocked(requestHgvInspectionSave).mockResolvedValue({id:'saved',items:[],status:'draft',revision:0});
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('/assets')) return Response.json({assets});
    if (url.includes('locked-defects')) return outstanding(url);
    if (url.includes('recent-completed-defects')) return Response.json({recentlyCompletedItems:[]});
    throw new Error('Unexpected URL: ' + url);
  }));
});
afterEach(() => {cleanup();vi.clearAllMocks();vi.unstubAllGlobals();});

async function start(id: string, waitForChecklist = true) {
  query = new URLSearchParams({hgvId:id});
  render(<NewHgvInspectionPage />);
  await waitFor(() => expect((screen.getByLabelText(/Current KM/) as HTMLInputElement).placeholder).toBe('e.g. 100'));
  fireEvent.change(screen.getByLabelText(/Daily Check Date/),{target:{value:'2026-11-01'}});
  fireEvent.change(screen.getByLabelText(/Current KM/),{target:{value:'100'}});
  fireEvent.click(screen.getByRole('button',{name:'Start Daily Check'}));
  if (waitForChecklist) await screen.findByText('26-Point HGV Safety Check');
}

describe('trailer handling from the driver Daily Check form', () => {
  it.each(['assets', 'employee-directory'])('identifies a failed %s request in setup diagnostics', async operation => {
    auth.isAdmin = true;
    query = new URLSearchParams();
    const failure = new TypeError('Failed to fetch');
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/assets')) {
        if (operation === 'assets') throw failure;
        return Response.json({assets});
      }
      if (operation === 'employee-directory') throw failure;
      return Response.json({users:[]});
    });

    try {
      render(<NewHgvInspectionPage />);
      expect(await screen.findByText('Failed to fetch')).toBeTruthy();
      expect(errorLog).toHaveBeenCalledWith('Error loading HGV inspection setup data:', failure, { operation });
    } finally {
      errorLog.mockRestore();
    }
  });

  it('recovers after a single failed setup read', async () => {
    vi.mocked(fetch).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await start('rigid');
    expect(vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith('/assets'))).toHaveLength(2);
  });

  it('rechecks a transport failure and resumes a matching draft without writing', async () => {
    await start('tractor');
    matchingDraft = true;
    failedReads = 1;
    fireEvent(window, new Event('pagehide'));
    await screen.findAllByText('Trailer \u00b7 C517773 (Nooteboom)');
    expect(failedReads).toBe(0);
    expect(requestHgvInspectionSave).not.toHaveBeenCalled();
  });

  it('never writes when both draft checks fail', async () => {
    await start('tractor');
    failedReads = 3;
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      fireEvent(window, new Event('pagehide'));
      await waitFor(() => expect(warning).toHaveBeenCalledWith(expect.stringContaining('Silent HGV'), expect.anything()));
      expect(failedReads).toBe(1);
      expect(requestHgvInspectionSave).not.toHaveBeenCalled();
    } finally {
      warning.mockRestore();
    }
  });

  it('returns to the checks list when a draft link no longer matches a visible draft', async () => {
    query = new URLSearchParams({id:'unavailable'});
    render(<NewHgvInspectionPage />);
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/hgv-inspections'));
    expect(screen.queryByRole('button', {name:'Retry opening draft'})).toBeNull();
    fireEvent(window, new Event('pagehide'));
    expect(requestHgvInspectionSave).not.toHaveBeenCalled();
  });

  it('does not redirect from the next page when a missing draft lookup finishes late', async () => {
    let finish!: (value: {data:null}) => void;
    pendingLookup = new Promise(resolve => { finish = resolve; });
    const lookupStarted = vi.spyOn(pendingLookup, 'then');
    query = new URLSearchParams({id:'pending'});
    const view = render(<NewHgvInspectionPage />);
    await waitFor(() => expect(lookupStarted).toHaveBeenCalled());
    view.unmount();
    finish({data:null});
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(router.replace).not.toHaveBeenCalled();
  });

  it.each([409, 401, 500])('handles a discard response with status %i', async status => {
    query = new URLSearchParams({id:'saved'});
    render(<NewHgvInspectionPage />);
    await screen.findAllByText('Trailer · C517773 (Nooteboom)');
    const link = document.createElement('a');
    link.href = '/dashboard';
    document.body.appendChild(link);
    try {
      fireEvent.click(link);
      const confirm = await screen.findByRole('button', {name:'Discard and leave'});
      vi.mocked(fetch).mockResolvedValueOnce(Response.json({
        error: status === 409 ? 'Only draft inspections can be discarded' : 'Request failed',
      }, {status}));
      fireEvent.click(confirm);
      await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/hgv-inspections/saved/discard', {method:'DELETE'}));
      if (status === 409) {
        await waitFor(() => expect(router.push).toHaveBeenCalledWith('/dashboard'));
        fireEvent(window, new Event('pagehide'));
        expect(requestHgvInspectionSave).not.toHaveBeenCalled();
      } else {
        await waitFor(() => expect(confirm.hasAttribute('disabled')).toBe(false));
        expect(router.push).not.toHaveBeenCalled();
      }
    } finally {
      link.remove();
    }
  });

  it('silently records the four N/A answers for a rigid HGV', async () => {
    await start('rigid');
    expect(screen.queryByText('Select trailer')).toBeNull();
    fireEvent(window,new Event('pagehide'));
    await waitFor(() => expect(requestHgvInspectionSave).toHaveBeenCalledWith(expect.objectContaining({
      status:'draft', hgvId:'rigid', trailerSelection:{kind:'none'},
      items:[23,24,25,26].map(item_number => expect.objectContaining({item_number,status:'na'})),
    })));
  });

  it('[trailer-walkaround-warning] shows the selected trailer warning without answering tractor Tyres, and clears it immediately when changing trailers', async () => {
    let releaseSecond: (() => void) | undefined;
    outstanding = async url => {
      if (url.includes('trailerHgvId=second')) {
        await new Promise<void>(resolve => { releaseSecond = resolve; });
        return Response.json({lockedItems:[], trailerWarnings:[]});
      }
      return Response.json({lockedItems:[], trailerWarnings:url.includes('trailerHgvId=trailer') ? [
        {actionId:'trailer-fault',item_description:'Tyres',comment:'Nooteboom tyre wall split'}
      ] : []});
    };
    await start('tractor');
    async function choose(label: string) {
      const area = document.querySelector<HTMLElement>('[data-trailer-picker]')!;
      const picker = within(area).getByRole('combobox');
      await waitFor(() => expect(picker.hasAttribute('disabled')).toBe(false));
      fireEvent.keyDown(picker,{key:'ArrowDown'});
      fireEvent.click(await screen.findByRole('option',{name:label}));
    }
    await choose('C517773 (Nooteboom)');
    expect((await screen.findAllByText(/Nooteboom tyre wall split/)).length).toBeGreaterThan(0);
    fireEvent(window,new Event('pagehide'));
    await waitFor(() => expect(requestHgvInspectionSave).toHaveBeenCalledWith(expect.objectContaining({
      trailerSelection:{kind:'fleet',trailerHgvId:'trailer'}, items:[],
    })));
    const pickerArea = within(document.querySelector<HTMLElement>('[data-trailer-picker]')!);
    fireEvent.click(pickerArea.getByRole('button',{name:'Change selection'}));
    await choose('T2 (Second trailer)');
    await waitFor(() => expect(releaseSecond).toBeTypeOf('function'));
    expect(screen.queryByText(/Nooteboom tyre wall split/)).toBeNull();
    releaseSecond!();
    await waitFor(() => expect(pickerArea.getByRole('button',{name:'Change selection'}).hasAttribute('disabled')).toBe(false));
    expect(screen.queryByText(/Nooteboom tyre wall split/)).toBeNull();
  }, 15000);

  it('opens a matching tractor draft without an initial write and preserves its pairing, note and photos', async () => {
    matchingDraft = true;
    await start('tractor');
    await screen.findAllByText('Trailer · C517773 (Nooteboom)');
    expect(await screen.findAllByRole('button', {name:'Manage photos for Brake Hoses'})).not.toHaveLength(0);
    expect(requestHgvInspectionSave).not.toHaveBeenCalled();
    fireEvent(window,new Event('pagehide'));
    await waitFor(() => expect(requestHgvInspectionSave).toHaveBeenCalledWith(expect.objectContaining({
      hintInspectionId:'saved', trailerSelection:{kind:'fleet',trailerHgvId:'trailer'},
      items:[expect.objectContaining({item_number:23,status:'ok',comments:'Existing trailer note'})],
    })));
  });

  it('leaves saved evidence untouched if hydration fails and allows reopening it', async () => {
    matchingDraft = true; failDraftItems = true;
    await start('tractor',false);
    const retry = await screen.findByRole('button',{name:'Retry opening draft'});
    fireEvent(window,new Event('pagehide'));
    expect(requestHgvInspectionSave).not.toHaveBeenCalled();
    failDraftItems = false;
  outstanding = async () => Response.json({lockedItems:[],trailerWarnings:[]});
    fireEvent.click(retry);
    await screen.findAllByText('Trailer · C517773 (Nooteboom)');
    expect(requestHgvInspectionSave).not.toHaveBeenCalled();
  });

  it('resumes a draft discovered during photo or page-hide saving before accepting new evidence', async () => {
    await start('tractor');
    matchingDraft = true;
    fireEvent(window,new Event('pagehide'));
    await screen.findAllByText('Trailer · C517773 (Nooteboom)');
    expect(requestHgvInspectionSave).not.toHaveBeenCalled();
  });

  it('restores a tractor draft and keeps its trailer and answers on the next save', async () => {
    query = new URLSearchParams({id:'saved'});
    render(<NewHgvInspectionPage />);
    await screen.findAllByText('Trailer · C517773 (Nooteboom)');
    expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes('trailerHgvId=trailer'))).toBe(true);
    fireEvent(window,new Event('pagehide'));
    await waitFor(() => expect(requestHgvInspectionSave).toHaveBeenCalledWith(expect.objectContaining({
      hintInspectionId:'saved', hgvId:'tractor', trailerSelection:{kind:'fleet',trailerHgvId:'trailer'},
      items:[expect.objectContaining({item_number:23,status:'ok'})],
    })));
  });
});
