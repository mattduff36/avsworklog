import { describe, expect, it, vi } from 'vitest';
import { isExpectedFleetDvlaLookupFailure, runFleetDvlaSync, type FleetSyncOptions } from '@/lib/services/fleet-dvla-sync';

describe('isExpectedFleetDvlaLookupFailure', () => {
  it('treats DVLA 404 lookup failures as expected external failures', () => {
    expect(
      isExpectedFleetDvlaLookupFailure('DVLA API Error: API request failed: 404 - Not Found')
    ).toBe(true);
  });

  it('does not suppress unrelated DVLA API failures', () => {
    expect(
      isExpectedFleetDvlaLookupFailure('DVLA API Error: API request failed: 500 - Internal Server Error')
    ).toBe(false);
  });

  it('does not suppress non-DVLA errors', () => {
    expect(isExpectedFleetDvlaLookupFailure('Database insert failed: duplicate key')).toBe(false);
  });
});

function setup(category = 'Trailer', registration = 'C123456', expiry: string | null = '2027-01-01') {
  const upsert = vi.fn(async (_row: Record<string, unknown>, _options: unknown) => ({ error: null }));
  const insert = vi.fn(async () => ({ error: null }));
  const getVehicleData = vi.fn(async () => ({ make: 'Example' }));
  const getMotExpiryData = vi.fn(async () => ({
    registration, motExpiryDate: expiry, rawData: { motTests: [{ expiryDate: expiry }] },
  }));
  const options = {
    targets: [{ assetType: 'hgv', assetId: 'asset', registrationNumber: 'C123456' }],
    triggeredBy: null, triggerType: 'auto_on_create',
    supabase: { from: (table: string) => ({
      select: () => ({ eq: () => ({ single: async () => ({
        data: table === 'hgvs' ? { reg_number: 'C123456', hgv_categories: { name: category } }
          : { tax_due_date: '2027-02-01', mot_due_date: '2026-01-01' },
      }) }) }),
      upsert, insert,
    }) },
    dvlaService: { getVehicleData }, motService: { getMotExpiryData },
  } as unknown as FleetSyncOptions;
  return { options, upsert, insert, getVehicleData, getMotExpiryData };
}

it('uses matching trailer test history without replacing vehicle or tax data', async () => {
  const { options, upsert, insert, getVehicleData, getMotExpiryData } = setup();
  expect((await runFleetDvlaSync(options)).successful).toBe(1);
  expect(getVehicleData).not.toHaveBeenCalled();
  expect(getMotExpiryData).toHaveBeenCalledWith('C123456');
  expect(upsert).toHaveBeenCalledWith(expect.objectContaining({ mot_due_date: '2027-01-01' }), expect.anything());
  expect(upsert.mock.calls[0][0]).not.toHaveProperty('tax_due_date');
  expect(upsert.mock.calls[0][0]).not.toHaveProperty('dvla_raw_data');
  expect(insert).toHaveBeenCalledWith(expect.objectContaining({ api_provider: 'MOT', tax_due_date_new: '2027-02-01' }));
});

it('keeps normal vehicle lookup for a similar identifier outside the trailer category', async () => {
  const { options, getVehicleData } = setup('Rigid');
  expect((await runFleetDvlaSync(options)).successful).toBe(1);
  expect(getVehicleData).toHaveBeenCalledWith('C123456');
});

it.each(['different asset', 'missing expiry', 'unavailable provider', 'provider error'])(
  'preserves the recorded trailer expiry on %s', async reason => {
    const { options, upsert, getMotExpiryData } = setup('Trailer', reason === 'different asset' ? 'C999999' : 'C123456',
      reason === 'missing expiry' ? null : '2027-01-01');
    if (reason === 'unavailable provider') options.motService = null;
    if (reason === 'provider error') getMotExpiryData.mockRejectedValue(new Error('Lookup failed'));
    expect((await runFleetDvlaSync(options)).failed).toBe(1);
    expect(upsert).toHaveBeenCalledWith(expect.objectContaining({ dvla_sync_status: 'error' }), expect.anything());
    expect(upsert.mock.calls[0][0]).not.toHaveProperty('mot_due_date');
  }
);
