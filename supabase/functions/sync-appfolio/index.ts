import { createClient } from 'jsr:@supabase/supabase-js@2';

const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
const supabaseKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const appfolioClientId = Deno.env.get('APPFOLIO_CLIENT_ID')!;
const appfolioClientSecret = Deno.env.get('APPFOLIO_CLIENT_SECRET')!;
const appfolioDatabase = Deno.env.get('APPFOLIO_DATABASE') || 'appreciateinc';

const supabase = createClient(supabaseUrl, supabaseKey);

interface SyncResult {
  report: string;
  success: boolean;
  rowsProcessed: number;
  error?: string;
}

async function fetchAppFolioReport(reportName: string, filters: Record<string, unknown> = {}): Promise<unknown[]> {
  const url = `https://${appfolioDatabase}.appfolio.com/api/v2/reports/${reportName}.json`;
  const auth = btoa(`${appfolioClientId}:${appfolioClientSecret}`);
  
  let allResults: unknown[] = [];
  let nextPageUrl: string | null = url;
  let isFirstRequest = true;
  
  while (nextPageUrl) {
    const response = await fetch(nextPageUrl, {
      method: 'POST', // next_page_url pages are POSTs too (a GET there returns 404)
      headers: {
        'Authorization': `Basic ${auth}`,
        'Content-Type': 'application/json'
      },
      body: isFirstRequest ? JSON.stringify({ ...filters, paginate_results: true }) : undefined
    });
    
    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`AppFolio API error ${response.status}: ${errorText}`);
    }
    
    const data = await response.json();
    
    if (Array.isArray(data)) {
      allResults = allResults.concat(data);
      nextPageUrl = null;
    } else if (data.results) {
      allResults = allResults.concat(data.results);
      // AppFolio returns next_page_url relative ("/api/v2/reports/...?metadata_id=...&page=2") — resolve it against the report URL.
      nextPageUrl = data.next_page_url ? new URL(data.next_page_url, url).toString() : null;
    } else {
      nextPageUrl = null;
    }
    
    isFirstRequest = false;
  }
  
  return allResults;
}

async function syncRentRoll(): Promise<SyncResult> {
  try {
    const data = await fetchAppFolioReport('rent_roll_itemized');
    const today = getTodayDate();
    
    const records = data.map((row: any) => ({
      snapshot_date: today,
      property: row.property_name,
      unit: row.unit,
      bed_bath: row.bd_ba,
      status: row.status,
      sqft: row.sqft ? parseInt(row.sqft) : null,
      total_rent: row.total ? parseFloat(row.total) : null,
      past_due: row.past_due ? parseFloat(row.past_due) : null,
      lease_from: row.lease_from || null,
      lease_to: row.lease_to || null,
      tenant_name: row.tenant || null
    }));
    
    // Delete today's records then insert fresh
    await supabase.from('rent_roll_snapshots').delete().eq('snapshot_date', today);
    
    const batchSize = 100;
    for (let i = 0; i < records.length; i += batchSize) {
      const batch = records.slice(i, i + batchSize);
      const { error } = await supabase.from('rent_roll_snapshots').insert(batch);
      if (error) throw new Error(JSON.stringify(error));
    }
    
    return { report: 'rent_roll', success: true, rowsProcessed: records.length };
  } catch (error: any) {
    return { report: 'rent_roll', success: false, rowsProcessed: 0, error: error?.message || String(error) };
  }
}

async function syncTenantTickler(): Promise<SyncResult> {
  try {
    const data = await fetchAppFolioReport('tenant_tickler');
    const today = getTodayDate();
    
    const records = data.map((row: any) => ({
      snapshot_date: today,
      event_date: row.occurred_date || null,
      event_type: row.event || null,
      property: row.property_name,
      unit: row.unit || null,
      tenant_name: row.tenant || null,
      rent: row.rent ? parseFloat(row.rent) : null
    }));
    
    await supabase.from('tenant_events').delete().eq('snapshot_date', today);
    const { error } = await supabase.from('tenant_events').insert(records);
    if (error) throw new Error(JSON.stringify(error));
    
    return { report: 'tenant_tickler', success: true, rowsProcessed: records.length };
  } catch (error: any) {
    return { report: 'tenant_tickler', success: false, rowsProcessed: 0, error: error?.message || String(error) };
  }
}

async function syncRenewalSummary(): Promise<SyncResult> {
  try {
    // Fetch with a wide date window: 2 years back to 2 years forward.
    // AppFolio defaults to only upcoming renewals; this captures sent offers
    // whose proposed start date is now in the past (e.g. pending MTM renewals).
    const today = new Date();
    const twoYearsAgo = new Date(today);
    twoYearsAgo.setFullYear(twoYearsAgo.getFullYear() - 2);
    const twoYearsOut = new Date(today);
    twoYearsOut.setFullYear(twoYearsOut.getFullYear() + 2);
    const fmt = (d: Date) => d.toISOString().split('T')[0];

    const data = await fetchAppFolioReport('renewal_summary', {
      'filters[renewal_date_from]': fmt(twoYearsAgo),
      'filters[renewal_date_to]': fmt(twoYearsOut),
      'per_page': 500,
    });
    console.log(`AppFolio renewal_summary returned ${data.length} records`);

    const records = data.map((row: any) => ({
      unit_name: row.unit_name || row.unit,
      property_name: row.property_name,
      tenant_name: row.tenant || null,
      lease_start: row.lease_start || null,
      lease_end: row.lease_end || null,
      rent: row.rent ? parseFloat(row.rent) : null,
      status: row.status || null,
      renewal_sent_date: row.renewal_sent_date || null,
      countersigned_date: row.countersigned_date || null,
      updated_at: new Date().toISOString()
    }));

    // Deduplicate by unique offer key before upsert (AppFolio can return dupes)
    const seen = new Set<string>();
    const uniqueRecords = records.filter((r: any) => {
      const key = `${r.property_name}|${r.unit_name}|${r.lease_start}|${r.lease_end}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    // Upsert by unique offer key (property, unit, lease_start, lease_end).
    // Together with the wide date window above, this preserves past-dated
    // pending offers that AppFolio would otherwise drop on subsequent syncs.
    const { error } = await supabase
      .from('renewal_summary')
      .upsert(uniqueRecords, { onConflict: 'property_name,unit_name,lease_start,lease_end' });
    if (error) throw new Error(JSON.stringify(error));

    return { report: 'renewal_summary', success: true, rowsProcessed: uniqueRecords.length };
  } catch (error: any) {
    return { report: 'renewal_summary', success: false, rowsProcessed: 0, error: error?.message || String(error) };
  }
}

async function syncShowings(): Promise<SyncResult> {
  try {
    const data = await fetchAppFolioReport('showings');

    const records = data.map((row: any) => ({
      showing_id: row.showing_id || null,
      guest_card_name: row.guest_card_name || null,
      guest_card_id: row.guest_card_id || null,
      inquiry_id: row.inquiry_id || null,
      email: row.email || null,
      phone: row.phone_number || null,
      property: row.property_name,
      showing_unit: row.unit || null,
      showing_time: row.showing_time || null,
      status: row.status || null,
      source: row.source || null,
      lead_type: row.lead_type || null,
      assigned_user: row.assigned_user || null,
      updated_at: new Date().toISOString()
    }));

    // Dedupe on the upsert conflict key (guest_card_name, property,
    // showing_time). AppFolio occasionally returns multiple rows with
    // the same triple; Postgres' ON CONFLICT DO UPDATE rejects the
    // entire batch in that case with "cannot affect row a second time".
    // Keep the last occurrence — they're effectively identical anyway.
    const dedupedByKey = new Map<string, typeof records[number]>();
    for (const r of records) {
      const key = `${r.guest_card_name ?? ''}||${r.property ?? ''}||${r.showing_time ?? ''}`;
      dedupedByKey.set(key, r);
    }
    const deduped = Array.from(dedupedByKey.values());

    const { error } = await supabase
      .from('showings')
      .upsert(deduped, {
        onConflict: 'guest_card_name,property,showing_time',
        ignoreDuplicates: false
      });

    if (error) throw new Error(JSON.stringify(error));

    return { report: 'showings', success: true, rowsProcessed: deduped.length };
  } catch (error: any) {
    return { report: 'showings', success: false, rowsProcessed: 0, error: error?.message || String(error) };
  }
}

async function syncRentalApplications(): Promise<SyncResult> {
  try {
    // Use from_date filter to get historical applications (required filter per API docs)
    const data = await fetchAppFolioReport('rental_applications', {
      from_date: '2025-01-01'
    });
    
    const records = data.map((row: any) => ({
      applicants: row.applicants || null,
      received: row.received || null,
      desired_move_in: row.desired_move_in || null,
      lease_start_date: row.lease_start_date || null,
      lead_source: row.lead_source || null,
      status: row.status || null,
      unit: row.unit_title || null,
      rental_application_id: row.rental_application_id ? String(row.rental_application_id) : null,
      // Applicant phone is the reliable link to a lead: the report's inquiry_id
      // is the APPLICATION's own inquiry (distinct from the guest card's
      // inquiry_id), so it can't be joined to leasing_reports. Leads are keyed
      // by phone10 everywhere else, so match applications the same way.
      phone_number: row.phone_number || null,
      updated_at: new Date().toISOString()
    })).filter((r: any) => r.applicants && r.received);
    
    // Use upsert to preserve historical data
    const { error } = await supabase
      .from('rental_applications')
      .upsert(records, {
        onConflict: 'applicants,received',
        ignoreDuplicates: false
      });

    if (error) throw new Error(JSON.stringify(error));

    // Backfill inquiry_source and inquiry_id from leasing_reports via name matching
    // leasing_reports uses "Last, First" format, rental_applications uses "First M. Last"
    await supabase.rpc('backfill_inquiry_source');

    return { report: 'rental_applications', success: true, rowsProcessed: records.length };
  } catch (error: any) {
    return { report: 'rental_applications', success: false, rowsProcessed: 0, error: error?.message || String(error) };
  }
}

async function syncGuestCards(): Promise<SyncResult> {
  try {
    // guest_card_statuses:'all' also returns Inactive (disqualified) and
    // "Application Completed" cards — the default report omits them. The
    // disqualification reason + PM notes ride along in the `notes` field.
    const data = await fetchAppFolioReport('guest_cards', { guest_card_statuses: 'all' });
    
    // Filter and deduplicate
    const validRecords = data.filter((row: any) => row.name && row.property_name && row.received);
    const seen = new Map();
    const uniqueRecords = validRecords.filter((row: any) => {
      const key = `${row.property_name}|${row.name}|${row.received}`;
      if (seen.has(key)) return false;
      seen.set(key, true);
      return true;
    });
    
    const records = uniqueRecords.map((row: any) => ({
      name: row.name,
      property: row.property_name,
      email: row.email_address || null,
      phone: row.phone_number || null,
      inquiry_received: row.received,
      last_activity_date: row.last_activity_date || null,
      // Full-precision copy of the same value. `last_activity_date` is a
      // date-only column (legacy); `last_activity_at` keeps the time part
      // when AppFolio provides it, which is what speed-to-lead needs.
      last_activity_at: row.last_activity_date || null,
      last_activity_type: row.last_activity_type || null,
      status: row.status || null,
      notes: row.notes || null,
      source: row.source || null,
      unit: row.unit || null,
      guest_card_id: row.guest_card_id ? String(row.guest_card_id) : null,
      guest_card_uuid: row.guest_card_uuid ? String(row.guest_card_uuid) : null,
      inquiry_id: row.inquiry_id ? String(row.inquiry_id) : null,
      updated_at: new Date().toISOString()
    }));
    
    // Use upsert to preserve historical data
    const batchSize = 50;
    for (let i = 0; i < records.length; i += batchSize) {
      const batch = records.slice(i, i + batchSize);
      const { error } = await supabase
        .from('leasing_reports')
        .upsert(batch, { 
          onConflict: 'name,property,inquiry_received',
          ignoreDuplicates: false 
        });
      if (error) throw new Error(JSON.stringify(error));
    }

    // Latch time-to-first-response: the first time we observe an outbound
    // response activity (Text/Email Sent, Auto-Response, Call) on a guest
    // card, stamp first_response_at and never overwrite it. Speed-to-lead is
    // then first_response_at - inquiry_received. Idempotent; safe every sync.
    const { error: latchError } = await supabase.rpc('latch_leasing_first_response');
    if (latchError) throw new Error(JSON.stringify(latchError));

    return { report: 'guest_cards', success: true, rowsProcessed: records.length };
  } catch (error: any) {
    return { report: 'guest_cards', success: false, rowsProcessed: 0, error: error?.message || String(error) };
  }
}

async function syncDelinquency(): Promise<SyncResult> {
  try {
    const data = await fetchAppFolioReport('delinquency');
    const today = getTodayDate();
    
    const records = data.map((row: any) => ({
      snapshot_date: today,
      property_name: row.property_name,
      property_id: row.property_id,
      unit: row.unit,
      unit_id: row.unit_id,
      occupancy_id: row.occupancy_id,
      name: row.name,
      tenant_status: row.tenant_status,
      phone_numbers: row.phone_numbers,
      primary_tenant_email: row.primary_tenant_email,
      move_in: row.move_in || null,
      move_out: row.move_out || null,
      deposit: row.deposit ? parseFloat(row.deposit) : null,
      rent: row.rent ? parseFloat(row.rent) : null,
      amount_receivable: row.amount_receivable ? parseFloat(row.amount_receivable) : null,
      not_yet_due: row.not_yet_due ? parseFloat(row.not_yet_due) : null,
      days_0_to_30: row['00_to30'] ? parseFloat(row['00_to30']) : null,
      days_30_to_60: row['30_to60'] ? parseFloat(row['30_to60']) : null,
      days_60_to_90: row['60_to90'] ? parseFloat(row['60_to90']) : null,
      days_90_plus: row['90_plus'] ? parseFloat(row['90_plus']) : null,
      last_payment: row.last_payment || null,
      payment_amount: row.payment_amount ? parseFloat(row.payment_amount) : null,
      in_collections: row.in_collections === 'Yes' || row.in_collections === true,
      synced_at: new Date().toISOString()
    }));
    
    // Use upsert to create daily snapshots - one record per tenant per day
    const { error } = await supabase
      .from('af_delinquency')
      .upsert(records, { 
        onConflict: 'snapshot_date,occupancy_id',
        ignoreDuplicates: false 
      });
    
    if (error) throw new Error(JSON.stringify(error));
    
    return { report: 'delinquency', success: true, rowsProcessed: records.length };
  } catch (error: any) {
    return { report: 'delinquency', success: false, rowsProcessed: 0, error: error?.message || String(error) };
  }
}

// NEW ENDPOINTS

async function syncVendorDirectory(): Promise<SyncResult> {
  try {
    const data = await fetchAppFolioReport('vendor_directory');
    
    const records = data.map((row: any) => ({
      vendor_id: row.vendor_id ? String(row.vendor_id) : null,
      company_name: row.company_name,
      name: row.name,
      first_name: row.first_name,
      last_name: row.last_name,
      address: row.address,
      street: row.street,
      city: row.city,
      state: row.state,
      zip: row.zip,
      phone_numbers: row.phone_numbers,
      email: row.email,
      default_gl_account: row.default_gl_account,
      payment_type: row.payment_type,
      send1099: row.send1099 === 'Yes' || row.send1099 === true,
      tags: row.tags,
      vendor_trades: row.vendor_trades,
      do_not_use_for_work_order: row.do_not_use_for_work_order === 'Yes',
      portal_activated: row.portal_activated === 'Yes'
    }));
    
    await supabase.rpc('truncate_af_vendor_directory');
    const { error } = await supabase.from('af_vendor_directory').insert(records);
    if (error) throw new Error(JSON.stringify(error));
    
    return { report: 'vendor_directory', success: true, rowsProcessed: records.length };
  } catch (error: any) {
    return { report: 'vendor_directory', success: false, rowsProcessed: 0, error: error?.message || String(error) };
  }
}

async function debugReport(reportName: string, filters: Record<string, unknown> = {}): Promise<SyncResult> {
  try {
    const data = await fetchAppFolioReport(reportName, filters);
    const sample = data.length > 0 ? Object.keys(data[0] as any).join(', ') : 'NO DATA';
    const sampleRow = data.length > 0 ? JSON.stringify(data[0]).slice(0, 800) : '';
    return { report: 'debug_' + reportName, success: true, rowsProcessed: data.length, error: `KEYS: ${sample} | SAMPLE: ${sampleRow}` };
  } catch (error: any) {
    return { report: 'debug_' + reportName, success: false, rowsProcessed: 0, error: error?.message || String(error) };
  }
}

async function syncUnitDirectory(): Promise<SyncResult> {
  try {
    const data = await fetchAppFolioReport('unit_directory');

    const records = data.map((row: any) => ({
      unit_id: row.unit_id ? Number(row.unit_id) : null,
      property_id: row.property_id ? Number(row.property_id) : null,
      property_name: row.property_name || null,
      property_full: row.property || null,
      unit_name: row.unit_name || null,
      unit_address: row.unit_address || null,
      unit_street: row.unit_street || null,
      unit_city: row.unit_city || null,
      unit_state: row.unit_state || null,
      unit_zip: row.unit_zip || null,
      unit_type: row.unit_type || null,
      rentable: row.rentable || null,
      rent_ready: row.rent_ready || null,
      visibility: row.visibility || null,
      posted_to_website: row.posted_to_website || null,
      posted_to_internet: row.posted_to_internet || null,
      sqft: row.sqft ? parseInt(row.sqft) : null,
      bedrooms: row.bedrooms != null ? Number(row.bedrooms) : null,
      bathrooms: row.bathrooms != null ? Number(row.bathrooms) : null,
      market_rent: row.market_rent ? Number(row.market_rent) : null,
      advertised_rent: row.advertised_rent ? Number(row.advertised_rent) : null,
      computed_market_rent: row.computed_market_rent ? Number(row.computed_market_rent) : null,
      legal_rent: row.legal_rent ? Number(row.legal_rent) : null,
      application_fee: row.application_fee ? Number(row.application_fee) : null,
      default_deposit: row.default_deposit ? Number(row.default_deposit) : null,
      marketing_title: row.marketing_title || null,
      marketing_description: row.marketing_description || null,
      unit_amenities: row.unit_amenities || null,
      unit_appliances: row.unit_appliances || null,
      unit_utilities: row.unit_utilities || null,
      resident_obligated_utilities: row.resident_obligated_utilities || null,
      you_tube_url: row.you_tube_url || null,
      ready_for_showing_on: row.ready_for_showing_on || null,
      created_on: row.created_on || null,
      rentable_uid: row.rentable_uid || null,
      unit_integration_id: row.unit_integration_id || null,
      portfolio_id: row.portfolio_id ? Number(row.portfolio_id) : null,
      synced_at: new Date().toISOString(),
    })).filter(r => r.unit_id != null);

    const { error } = await supabase
      .from('af_unit_directory')
      .upsert(records, { onConflict: 'unit_id' });
    if (error) throw new Error(JSON.stringify(error));

    return { report: 'unit_directory', success: true, rowsProcessed: records.length };
  } catch (error: any) {
    return { report: 'unit_directory', success: false, rowsProcessed: 0, error: error?.message || String(error) };
  }
}

async function syncOwnerDirectory(): Promise<SyncResult> {
  try {
    const data = await fetchAppFolioReport('owner_directory');

    const records = data.map((row: any) => ({
      owner_id: row.owner_id ? Number(row.owner_id) : null,
      name: row.name,
      first_name: row.first_name || null,
      last_name: row.last_name || null,
      email: row.email || null,
      phone_numbers: row.phone_numbers || null,
      payment_type: row.payment_type || null,
      properties_owned: row.properties_owned || null,
      properties_owned_ids: row.properties_owned_i_ds || null,
      address: row.address || null,
      city: row.city || null,
      state: row.state || null,
      zip: row.zip || null,
      tags: row.tags || null,
      hold_payments: row.hold_payments === 'Yes' || row.hold_payments === true,
      synced_at: new Date().toISOString()
    }));

    await supabase.rpc('truncate_af_owner_directory');
    const { error } = await supabase.from('af_owner_directory').insert(records);
    if (error) throw new Error(JSON.stringify(error));

    return { report: 'owner_directory', success: true, rowsProcessed: records.length };
  } catch (error: any) {
    return { report: 'owner_directory', success: false, rowsProcessed: 0, error: error?.message || String(error) };
  }
}

async function syncPropertyDirectory(): Promise<SyncResult> {
  try {
    const data = await fetchAppFolioReport('property_directory');

    const records = data.map((row: any) => ({
      property_id: row.property_id,
      property_name: row.property_name,
      property_address: row.property_address,
      property_street: row.property_street,
      property_city: row.property_city,
      property_state: row.property_state,
      property_zip: row.property_zip,
      property_type: row.property_type,
      market_rent: row.market_rent ? parseFloat(row.market_rent) : null,
      units: row.units ? parseInt(row.units) : null,
      sqft: row.sqft ? parseInt(row.sqft) : null,
      management_fee_percent: row.management_fee_percent ? parseFloat(row.management_fee_percent) : null,
      reserve: row.reserve ? parseFloat(row.reserve) : null,
      portfolio: row.portfolio,
      year_built: row.year_built ? parseInt(row.year_built) : null,
      amenities: row.amenities,
      owner_ids: row.owner_i_ds || null,
      owners: row.owners || null,
      // AppFolio returns this as a comma-separated list ("4, 7, 8"), so
      // Number() produced NaN and every multi-group property stored null.
      property_group_id: row.property_group_id || null,
      portfolio_id: row.portfolio_id ? Number(row.portfolio_id) : null,
      // The report carries 86 columns; these are the ones we actually use.
      // property_integration_id is the id AppFolio gives syndication
      // partners — what Zillow calls the Property Feed Listing ID.
      property_integration_id: row.property_integration_id || null,
      portfolio_uuid: row.portfolio_uuid || null,
      marketing_email_address: row.marketing_email_address || null,
      visibility: row.visibility || null,
      listing_type: row.listing_type || null,
      property_class: row.property_class || null,
      property_county: row.property_county || null,
      property_street2: row.property_street2 || null,
      description: row.description || null,
      site_manager_name: row.site_manager_name || null,
      management_start_date: row.management_start_date || null,
      management_end_date: row.management_end_date || null,
      management_end_reason: row.management_end_reason || null,
      premium_leads_status: row.premium_leads_status || null,
      premium_leads_activation_date: row.premium_leads_activation_date || null,
      premium_leads_monthly_cap: row.premium_leads_monthly_cap ? parseFloat(row.premium_leads_monthly_cap) : null,
    }));
    
    await supabase.rpc('truncate_af_property_directory');
    const { error } = await supabase.from('af_property_directory').insert(records);
    if (error) throw new Error(JSON.stringify(error));
    
    return { report: 'property_directory', success: true, rowsProcessed: records.length };
  } catch (error: any) {
    return { report: 'property_directory', success: false, rowsProcessed: 0, error: error?.message || String(error) };
  }
}

async function syncTenantLedger(): Promise<SyncResult> {
  try {
    const data = await fetchAppFolioReport('tenant_ledger', {
      from_date: '2025-10-01',
      to_date: getTodayDate()
    });
    
    const records = data.map((row: any) => ({
      date: row.date || null,
      payer: row.payer,
      description: row.description,
      debit: row.debit ? parseFloat(row.debit) : null,
      credit: row.credit ? parseFloat(row.credit) : null,
      credit_debit_balance: row.credit_debit_balance ? parseFloat(row.credit_debit_balance) : null
    }));
    
    await supabase.rpc('truncate_af_tenant_ledger');
    
    // Insert in batches
    const batchSize = 100;
    for (let i = 0; i < records.length; i += batchSize) {
      const batch = records.slice(i, i + batchSize);
      const { error } = await supabase.from('af_tenant_ledger').insert(batch);
      if (error) throw new Error(JSON.stringify(error));
    }
    
    return { report: 'tenant_ledger', success: true, rowsProcessed: records.length };
  } catch (error: any) {
    return { report: 'tenant_ledger', success: false, rowsProcessed: 0, error: error?.message || String(error) };
  }
}

async function syncLeaseHistory(): Promise<SyncResult> {
  try {
    const data = await fetchAppFolioReport('lease_history');
    
    const records = data.map((row: any) => ({
      unit_name: row.unit_name,
      property_name: row.property_name,
      property_id: row.property_id,
      unit_type: row.unit_type,
      tenant_name: row.tenant_name,
      lease_start: row.lease_start || null,
      lease_end: row.lease_end || null,
      rent: row.rent ? parseFloat(row.rent) : null,
      most_recent_rent: row.most_recent_rent ? parseFloat(row.most_recent_rent) : null,
      market_rent: row.market_rent ? parseFloat(row.market_rent) : null,
      status: row.status,
      renewal: row.renewal === 'Yes' || row.renewal === true,
      security_deposit: row.security_deposit ? parseFloat(row.security_deposit) : null,
      move_in: row.move_in || null,
      move_out: row.move_out || null,
      occupancy_id: row.occupancy_id,
      tenant_id: row.tenant_id,
      unit_id: row.unit_id
    }));
    
    await supabase.rpc('truncate_af_lease_history');
    const { error } = await supabase.from('af_lease_history').insert(records);
    if (error) throw new Error(JSON.stringify(error));
    
    return { report: 'lease_history', success: true, rowsProcessed: records.length };
  } catch (error: any) {
    return { report: 'lease_history', success: false, rowsProcessed: 0, error: error?.message || String(error) };
  }
}

async function syncOccupancySummary(): Promise<SyncResult> {
  try {
    const data = await fetchAppFolioReport('occupancy_summary');
    const today = getTodayDate();
    
    const records = data.map((row: any) => ({
      snapshot_date: today,
      property: row.property,
      property_id: row.property_id,
      unit_type: row.unit_type,
      bedrooms: row.bedrooms,
      bathrooms: row.bathrooms,
      number_of_units: row.number_of_units ? parseInt(row.number_of_units) : null,
      occupied: row.occupied ? parseInt(row.occupied) : null,
      percent_occupied: row.percent_occupied ? parseFloat(row.percent_occupied) : null,
      average_square_feet: row.average_square_feet ? parseFloat(row.average_square_feet) : null,
      average_market_rent: row.average_market_rent ? parseFloat(row.average_market_rent) : null,
      average_rent: row.average_rent ? parseFloat(row.average_rent) : null,
      vacant_rented: row.vacant_rented ? parseInt(row.vacant_rented) : null,
      vacant_unrented: row.vacant_unrented ? parseInt(row.vacant_unrented) : null,
      notice_rented: row.notice_rented ? parseInt(row.notice_rented) : null,
      notice_unrented: row.notice_unrented ? parseInt(row.notice_unrented) : null
    }));
    
    await supabase.rpc('truncate_af_occupancy_summary');
    const { error } = await supabase.from('af_occupancy_summary').insert(records);
    if (error) throw new Error(JSON.stringify(error));
    
    return { report: 'occupancy_summary', success: true, rowsProcessed: records.length };
  } catch (error: any) {
    return { report: 'occupancy_summary', success: false, rowsProcessed: 0, error: error?.message || String(error) };
  }
}

function parseDate(dateStr: string | null | undefined): string | null {
  if (!dateStr) return null;
  // Handle multiple dates like "02/01/2026, 02/04/2026" - take first one
  const firstDate = dateStr.split(',')[0].trim();
  // Try to parse and return ISO format
  const parsed = new Date(firstDate);
  if (isNaN(parsed.getTime())) return null;
  return parsed.toISOString().split('T')[0];
}

async function syncChargeDetail(): Promise<SyncResult> {
  try {
    const data = await fetchAppFolioReport('charge_detail');
    
    const records = data.map((row: any) => ({
      txn_id: row.txn_id ? String(row.txn_id) : null,
      property_name: row.property_name,
      property_id: row.property_id,
      unit: row.unit,
      unit_id: row.unit_id,
      charge_date: parseDate(row.charge_date),
      account_name: row.account_name,
      account_number: row.account_number,
      received_from: row.received_from,
      charge_amount: row.charge_amount ? parseFloat(row.charge_amount) : null,
      charge_description: row.charge_description,
      paid_amount: row.paid_amount ? parseFloat(row.paid_amount) : null,
      receipt_date: parseDate(row.receipt_date),
      created_at: row.created_at || null
    }));
    
    await supabase.rpc('truncate_af_charge_detail');
    
    const batchSize = 100;
    for (let i = 0; i < records.length; i += batchSize) {
      const batch = records.slice(i, i + batchSize);
      const { error } = await supabase.from('af_charge_detail').insert(batch);
      if (error) throw new Error(JSON.stringify(error));
    }
    
    return { report: 'charge_detail', success: true, rowsProcessed: records.length };
  } catch (error: any) {
    return { report: 'charge_detail', success: false, rowsProcessed: 0, error: error?.message || String(error) };
  }
}

async function syncGeneralLedger(): Promise<SyncResult> {
  try {
    const data = await fetchAppFolioReport('general_ledger');
    
    const records = data.map((row: any) => ({
      txn_id: row.txn_id ? String(row.txn_id) : null,
      account_name: row.account_name,
      account_number: row.account_number,
      property_name: row.property_name,
      property_id: row.property_id,
      unit: row.unit,
      unit_id: row.unit_id,
      post_date: row.post_date || null,
      month: row.month ? parseInt(row.month) : null,
      quarter: row.quarter ? parseInt(row.quarter) : null,
      year: row.year ? parseInt(row.year) : null,
      party_name: row.party_name,
      type: row.type,
      reference: row.reference,
      debit: row.debit ? parseFloat(row.debit) : null,
      credit: row.credit ? parseFloat(row.credit) : null,
      credit_debit_balance: row.credit_debit_balance ? parseFloat(row.credit_debit_balance) : null,
      description: row.description,
      remarks: row.remarks,
      created_by: row.created_by
    }));
    
    await supabase.rpc('truncate_af_general_ledger');
    
    const batchSize = 100;
    for (let i = 0; i < records.length; i += batchSize) {
      const batch = records.slice(i, i + batchSize);
      const { error } = await supabase.from('af_general_ledger').insert(batch);
      if (error) throw new Error(JSON.stringify(error));
    }
    
    return { report: 'general_ledger', success: true, rowsProcessed: records.length };
  } catch (error: any) {
    return { report: 'general_ledger', success: false, rowsProcessed: 0, error: error?.message || String(error) };
  }
}

async function syncChartOfAccounts(): Promise<SyncResult> {
  try {
    const data = await fetchAppFolioReport('chart_of_accounts');
    
    const records = data.map((row: any) => ({
      gl_account_id: row.gl_account_id,
      number: row.number,
      account_name: row.account_name,
      account_type: row.account_type,
      sub_accountof: row.sub_accountof,
      offset_account: row.offset_account,
      hidden: row.hidden === 'Yes' || row.hidden === true
    }));
    
    await supabase.rpc('truncate_af_chart_of_accounts');
    const { error } = await supabase.from('af_chart_of_accounts').insert(records);
    if (error) throw new Error(JSON.stringify(error));
    
    return { report: 'chart_of_accounts', success: true, rowsProcessed: records.length };
  } catch (error: any) {
    return { report: 'chart_of_accounts', success: false, rowsProcessed: 0, error: error?.message || String(error) };
  }
}

async function syncTrialBalance(): Promise<SyncResult> {
  try {
    const data = await fetchAppFolioReport('trial_balance');
    const today = getTodayDate();
    
    const records = data.map((row: any) => ({
      snapshot_date: today,
      account_name: row.account_name,
      balance_forward: row.balance_forward ? parseFloat(row.balance_forward) : null,
      debit: row.debit ? parseFloat(row.debit) : null,
      credit: row.credit ? parseFloat(row.credit) : null,
      ending_balance: row.ending_balance ? parseFloat(row.ending_balance) : null
    }));
    
    await supabase.rpc('truncate_af_trial_balance');
    const { error } = await supabase.from('af_trial_balance').insert(records);
    if (error) throw new Error(JSON.stringify(error));
    
    return { report: 'trial_balance', success: true, rowsProcessed: records.length };
  } catch (error: any) {
    return { report: 'trial_balance', success: false, rowsProcessed: 0, error: error?.message || String(error) };
  }
}

async function syncProspectSourceTracking(): Promise<SyncResult> {
  try {
    const data = await fetchAppFolioReport('prospect_source_tracking');
    const today = getTodayDate();
    
    const records = data.map((row: any) => ({
      snapshot_date: today,
      source: row.source,
      guest_card_inquiries: row.guest_card_inquiries ? parseInt(row.guest_card_inquiries) : null,
      showings: row.showings ? parseInt(row.showings) : null,
      applications: row.applications ? parseInt(row.applications) : null,
      approved_applications: row.approved_applications ? parseInt(row.approved_applications) : null,
      converted_tenants: row.converted_tenants ? parseInt(row.converted_tenants) : null
    }));
    
    await supabase.rpc('truncate_af_prospect_source_tracking');
    const { error } = await supabase.from('af_prospect_source_tracking').insert(records);
    if (error) throw new Error(JSON.stringify(error));
    
    return { report: 'prospect_source_tracking', success: true, rowsProcessed: records.length };
  } catch (error: any) {
    return { report: 'prospect_source_tracking', success: false, rowsProcessed: 0, error: error?.message || String(error) };
  }
}

async function syncBillDetail(): Promise<SyncResult> {
  try {
    // bill_detail uses occurred_on_from/to, not from_date/to_date
    const data = await fetchAppFolioReport('bill_detail', {
      occurred_on_from: '2025-01-01',
      occurred_on_to: getTodayDate()
    });

    const records = data.map((row: any) => {
      // Amount = paid + unpaid (gives total bill amount)
      const paid = row.paid ? parseFloat(row.paid) : 0;
      const unpaid = row.unpaid ? parseFloat(row.unpaid) : 0;
      const totalAmount = paid + unpaid;

      // Derive status from payment state
      let status: string | null = null;
      if (row.payment_date) {
        status = 'Paid';
      } else if (row.approval_status === 'Approved' && unpaid > 0) {
        status = 'Unpaid';
      } else if (row.approval_status) {
        status = row.approval_status;
      }

      return {
        bill_id: row.txn_id ? String(row.txn_id) : null,
        vendor_name: row.payee_name,
        vendor_id: row.vendor_id ? String(row.vendor_id) : (row.party_id ? String(row.party_id) : null),
        property_name: row.property_name,
        property_id: row.property_id ? String(row.property_id) : null,
        bill_date: row.bill_date || null,
        due_date: row.due_date || null,
        paid_date: row.payment_date || null,
        bill_number: row.reference_number || null,
        memo: row.description || null,
        unit: row.unit || null,
        gl_account_name: row.account_name || null,
        gl_account_id: row.account_number ? String(row.account_number) : null,
        amount: totalAmount || null,
        status,
        synced_at: new Date().toISOString()
      };
    });

    await supabase.rpc('truncate_af_bill_detail');

    const batchSize = 100;
    for (let i = 0; i < records.length; i += batchSize) {
      const batch = records.slice(i, i + batchSize);
      const { error } = await supabase.from('af_bill_detail').insert(batch);
      if (error) throw new Error(JSON.stringify(error));
    }

    return { report: 'bill_detail', success: true, rowsProcessed: records.length };
  } catch (error: any) {
    return { report: 'bill_detail', success: false, rowsProcessed: 0, error: error?.message || String(error) };
  }
}

async function syncTenantDirectory(): Promise<SyncResult> {
  try {
    // Include all tenant statuses to get eviction/prior tenant contact info
    const data = await fetchAppFolioReport('tenant_directory', { 
      tenant_statuses: 'all'
    });
    
    const records = data.map((row: any) => ({
      // API returns 'selected_tenant_id' for tenant directory
      tenant_id: row.selected_tenant_id,
      // The report's name field is "tenant" (also first_name/last_name); the
      // old tenant_name/name guesses never matched, so names were always null.
      tenant_name: row.tenant || [row.first_name, row.last_name].filter(Boolean).join(' ') || row.tenant_name || null,
      property_name: row.property_name,
      property_id: row.property_id,
      unit: row.unit,
      unit_id: row.unit_id,
      occupancy_id: row.occupancy_id,
      phone_numbers: row.phone_numbers,
      email: row.emails || row.email || row.primary_email || null,
      status: row.status,
      move_in: row.move_in || null,
      move_out: row.move_out || null,
      lease_start: row.lease_start || null,
      lease_end: row.lease_end || null,
      synced_at: new Date().toISOString()
    }));
    
    await supabase.rpc('truncate_af_tenant_directory');
    
    const batchSize = 100;
    for (let i = 0; i < records.length; i += batchSize) {
      const batch = records.slice(i, i + batchSize);
      const { error } = await supabase.from('af_tenant_directory').insert(batch);
      if (error) throw new Error(JSON.stringify(error));
    }
    
    return { report: 'tenant_directory', success: true, rowsProcessed: records.length };
  } catch (error: any) {
    return { report: 'tenant_directory', success: false, rowsProcessed: 0, error: error?.message || String(error) };
  }
}

async function syncWorkOrders(): Promise<SyncResult> {
  try {
    const data = await fetchAppFolioReport('work_order', {
      work_order_statuses: 'all'
    });

    const records = data.map((row: any) => ({
      work_order_id: row.work_order_id,
      work_order_number: row.work_order_number,
      service_request_id: row.service_request_id,
      service_request_number: row.service_request_number ? String(row.service_request_number) : null,
      service_request_description: row.service_request_description,
      job_description: row.job_description,
      instructions: row.instructions,
      status: row.status,
      priority: row.priority,
      work_order_type: row.work_order_type,
      work_order_issue: row.work_order_issue,
      property_name: row.property_name,
      property_id: row.property_id,
      unit_name: row.unit_name,
      unit_id: row.unit_id,
      occupancy_id: row.occupancy_id,
      primary_tenant: row.primary_tenant,
      primary_tenant_email: row.primary_tenant_email,
      primary_tenant_phone: row.primary_tenant_phone_number,
      requesting_tenant: row.requesting_tenant,
      submitted_by_tenant: row.submitted_by_tenant === 'Yes',
      vendor: row.vendor,
      vendor_id: row.vendor_id,
      vendor_trade: row.vendor_trade,
      created_at: row.created_at || null,
      created_by: row.created_by,
      assigned_user: row.assigned_user,
      scheduled_start: row.scheduled_start || null,
      scheduled_end: row.scheduled_end || null,
      work_completed_on: row.work_completed_on || null,
      completed_on: row.completed_on || null,
      canceled_on: row.canceled_on || null,
      follow_up_on: row.follow_up_on || null,
      estimate_req_on: row.estimate_req_on || null,
      estimated_on: row.estimated_on || null,
      estimate_amount: row.estimate_amount ? parseFloat(row.estimate_amount) : null,
      estimate_approval_status: row.estimate_approval_status,
      estimate_approved_on: row.estimate_approved_on || null,
      amount: row.amount ? parseFloat(row.amount) : null,
      invoice: row.invoice,
      vendor_bill_id: row.vendor_bill_id ? String(row.vendor_bill_id) : null,
      vendor_bill_amount: row.vendor_bill_amount ? parseFloat(row.vendor_bill_amount) : null,
      vendor_charge_id: row.vendor_charge_id ? String(row.vendor_charge_id) : null,
      vendor_charge_amount: row.vendor_charge_amount ? parseFloat(row.vendor_charge_amount) : null,
      tenant_total_charge_amount: row.tenant_total_charge_amount ? parseFloat(row.tenant_total_charge_amount) : null,
      tenant_charge_ids: row.tenant_charge_ids,
      corporate_charge_id: row.corporate_charge_id ? String(row.corporate_charge_id) : null,
      corporate_charge_amount: row.corporate_charge_amount ? parseFloat(row.corporate_charge_amount) : null,
      discount_amount: row.discount_amount ? parseFloat(row.discount_amount) : null,
      discount_bill_id: row.discount_bill_id ? String(row.discount_bill_id) : null,
      markup_amount: row.markup_amount ? parseFloat(row.markup_amount) : null,
      markup_bill_id: row.markup_bill_id ? String(row.markup_bill_id) : null,
      last_billed_on: row.last_billed_on || null,
      recurring: row.recurring === 'Yes',
      maintenance_limit: row.maintenance_limit ? parseFloat(row.maintenance_limit) : null,
      status_notes: row.status_notes,
      unit_turn_id: row.unit_turn_id,
      unit_turn_category: row.unit_turn_category,
      inspection_id: row.inspection_id,
      inspection_date: row.inspection_date || null,
      survey_id: row.survey_id,
      vendor_portal_invoices: row.vendor_portal_invoices,
      synced_at: new Date().toISOString()
    }));

    await supabase.rpc('truncate_af_work_orders');

    const batchSize = 100;
    for (let i = 0; i < records.length; i += batchSize) {
      const batch = records.slice(i, i + batchSize);
      const { error } = await supabase.from('af_work_orders').insert(batch);
      if (error) throw new Error(JSON.stringify(error));
    }

    return { report: 'work_order', success: true, rowsProcessed: records.length };
  } catch (error: any) {
    return { report: 'work_order', success: false, rowsProcessed: 0, error: error?.message || String(error) };
  }
}

async function syncIncomeRegister(): Promise<SyncResult> {
  try {
    const data = await fetchAppFolioReport('income_register', {
      receipt_date_from: '2025-10-01',
      receipt_date_to: getTodayDate()
    });

    const records = data.map((row: any) => ({
      txn_id: row.txn_id ? String(row.txn_id) : null,
      receipt_id: row.receipt_id ? String(row.receipt_id) : null,
      receipt_date: row.receipt_date || null,
      receipt_amount: row.receipt_amount ? parseFloat(row.receipt_amount) : null,
      charge_amount: row.charge_amount ? parseFloat(row.charge_amount) : null,
      payer: row.payer || null,
      reference: row.reference || null,
      description: row.description || null,
      property_name: row.property_name || null,
      property_id: row.property_id || null,
      unit: row.unit || null,
      unit_id: row.unit_id || null,
      account_name: row.account_name || null,
      account_number: row.account_number || null,
    }));

    await supabase.rpc('truncate_af_income_register');

    const batchSize = 100;
    for (let i = 0; i < records.length; i += batchSize) {
      const batch = records.slice(i, i + batchSize);
      const { error } = await supabase.from('af_income_register').insert(batch);
      if (error) throw new Error(JSON.stringify(error));
    }

    return { report: 'income_register', success: true, rowsProcessed: records.length };
  } catch (error: any) {
    return { report: 'income_register', success: false, rowsProcessed: 0, error: error?.message || String(error) };
  }
}

async function syncCashFlow(): Promise<SyncResult> {
  try {
    const today = getTodayDate();
    const todayDate = new Date(today + 'T12:00:00Z');
    const allRecords: any[] = [];

    // Build property ID -> name map from af_property_directory
    const { data: propDir } = await supabase
      .from('af_property_directory')
      .select('property_id, property_name');
    const propMap = new Map<number, string>();
    for (const p of (propDir || [])) {
      propMap.set(Number(p.property_id), p.property_name);
    }

    // ── Unpaid-bills point-in-time snapshot ─────────────────────────────
    // Compute the current unpaid total per property (and portfolio) ONCE,
    // up front, from af_bill_detail (which is overwritten each sync, so
    // it reflects "right now"). We'll append an Unpaid Bills row for
    // every (period, property) combo below so the Day-of-Month /
    // Month-End views pick it up the same way they pick cash-flow rows.
    const { data: unpaidRows } = await supabase
      .from('af_bill_detail')
      .select('property_name, amount')
      .is('paid_date', null)
      .not('bill_date', 'is', null)
      .lte('bill_date', today);
    const unpaidByProperty = new Map<string, number>();
    let unpaidTotal = 0;
    for (const b of unpaidRows || []) {
      const amt = Number(b.amount) || 0;
      if (!b.property_name) continue;
      unpaidByProperty.set(b.property_name, (unpaidByProperty.get(b.property_name) || 0) + amt);
      unpaidTotal += amt;
    }
    unpaidByProperty.set('Total', unpaidTotal);

    // Build account number -> COA info map
    const { data: coaData } = await supabase
      .from('af_chart_of_accounts')
      .select('number, account_name, account_type, sub_accountof');
    const coaMap = new Map<string, { account_type: string; sub_accountof: string | null }>();
    for (const c of (coaData || [])) {
      if (c.number) coaMap.set(c.number, { account_type: c.account_type, sub_accountof: c.sub_accountof });
    }

    // Map AppFolio account_type to our row_type categories
    function classifyByCoA(acctNum: string): { rowType: string; accountType: string; parentAccount: string | null } {
      const coa = acctNum ? coaMap.get(acctNum) : null;
      if (coa) {
        const at = coa.account_type;
        let rowType = 'income';
        if (at === 'Income') rowType = 'income';
        else if (at === 'Expense') rowType = 'expense';
        else if (at === 'Other Income') rowType = 'other_income';
        else if (at === 'Other Expense') rowType = 'other_expense';
        else rowType = 'other';
        return { rowType, accountType: at, parentAccount: coa.sub_accountof };
      }
      // Fallback by number range
      if (acctNum) {
        const num = parseFloat(acctNum);
        if (num >= 4000 && num < 5000) return { rowType: 'income', accountType: 'Income', parentAccount: null };
        if (num >= 5000 && num < 7000) return { rowType: 'expense', accountType: 'Expense', parentAccount: null };
        if (num >= 7000 && num < 8000) return { rowType: 'other_income', accountType: 'Other Income', parentAccount: null };
        if (num >= 8000) return { rowType: 'other_expense', accountType: 'Other Expense', parentAccount: null };
      }
      return { rowType: 'income', accountType: 'Income', parentAccount: null };
    }

    const fetchedPeriods: string[] = [];
    for (let m = 11; m >= 0; m--) {
      const monthDate = new Date(todayDate);
      monthDate.setMonth(monthDate.getMonth() - m);
      const year = monthDate.getFullYear();
      const month = monthDate.getMonth();
      const periodStart = `${year}-${String(month + 1).padStart(2, '0')}-01`;
      const lastDay = new Date(year, month + 1, 0).getDate();
      const periodEnd = `${year}-${String(month + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;

      let data: unknown[];
      try {
        data = await fetchAppFolioReport('cash_flow_comparison', {
          posted_on_from: periodStart,
          posted_on_to: periodEnd
        });
      } catch (err: any) {
        console.error(`Cash flow fetch failed for ${periodStart}: ${err?.message}`);
        continue;
      }

      if (!data || data.length === 0) continue;
      fetchedPeriods.push(periodStart);

      // Track totals per property for computing summary rows
      const incomeTotals = new Map<string, number>();
      const expenseTotals = new Map<string, number>();
      const otherTotals = new Map<string, number>();

      for (const row of data as any[]) {
        const accountName = (row.account_name || '').toString().trim();
        if (!accountName) continue;
        const accountNumber = (row.account_number || '').toString().trim();

        // Skip AppFolio's built-in total/summary rows (empty account_number)
        // We compute our own summary rows (NOI, Total Income, Total Expense, etc.)
        if (!accountNumber) continue;

        const { rowType, accountType, parentAccount } = classifyByCoA(accountNumber);
        const ts = new Date().toISOString();

        // Helper to accumulate totals
        function addToTotals(propName: string, val: number) {
          if (rowType === 'income') incomeTotals.set(propName, (incomeTotals.get(propName) || 0) + val);
          else if (rowType === 'expense') expenseTotals.set(propName, (expenseTotals.get(propName) || 0) + val);
          else otherTotals.set(propName, (otherTotals.get(propName) || 0) + val);
        }

        const baseRecord = {
          period_start: periodStart, period_end: periodEnd,
          account_name: accountName, account_path: parentAccount, account_depth: parentAccount ? 1 : 0,
          row_type: rowType, account_type: accountType, account_number: accountNumber,
          parent_account: parentAccount, synced_at: ts
        };

        // Parse total column
        const totalVal = row.total ? parseFloat(String(row.total).replace(/,/g, '')) : null;
        if (totalVal !== null && !isNaN(totalVal)) {
          allRecords.push({ ...baseRecord, property_name: 'Total', amount: totalVal });
          addToTotals('Total', totalVal);
        }

        // Parse per-property amounts from properties array: [{id, value}, ...]
        const properties = row.properties;
        if (Array.isArray(properties)) {
          for (const prop of properties) {
            const propId = Number(prop.id);
            const propName = propMap.get(propId) || `Property ${propId}`;
            const val = prop.value ? parseFloat(String(prop.value).replace(/,/g, '')) : null;
            if (val === null || isNaN(val) || val === 0) continue;

            allRecords.push({ ...baseRecord, property_name: propName, amount: val });
            addToTotals(propName, val);
          }
        }
      }

      // Add computed summary rows for each property
      const allProps = new Set([...incomeTotals.keys(), ...expenseTotals.keys(), ...otherTotals.keys()]);
      for (const prop of allProps) {
        const income = incomeTotals.get(prop) || 0;
        const expense = expenseTotals.get(prop) || 0;
        const other = otherTotals.get(prop) || 0;
        const noi = income - expense;
        const cashFlow = noi + other;
        const ts = new Date().toISOString();

        for (const sr of [
          { account_name: 'Total Operating Income', row_type: 'total_income', amount: income },
          { account_name: 'Total Operating Expense', row_type: 'total_expense', amount: expense },
          { account_name: 'NOI - Net Operating Income', row_type: 'noi', amount: noi },
          { account_name: 'Net Other Items', row_type: 'net_other', amount: other },
          { account_name: 'Cash Flow', row_type: 'cash_flow', amount: cashFlow },
        ]) {
          allRecords.push({
            period_start: periodStart, period_end: periodEnd,
            account_name: sr.account_name, account_path: null, account_depth: 0,
            row_type: sr.row_type, property_name: prop, amount: sr.amount, synced_at: ts
          });
        }

        // Unpaid Bills point-in-time snapshot for this (period, property).
        // Amount is the CURRENT unpaid total for the property; synced_at is
        // `ts` (now), so the Day-of-Month / Month-End views treat it the
        // same as any cash-flow row. row_type='unpaid_bills' keeps it out
        // of NOI / Total Expense / Cash Flow calculations and out of the
        // detail table's account breakdown.
        allRecords.push({
          period_start: periodStart, period_end: periodEnd,
          account_name: 'Unpaid Bills', account_path: null, account_depth: 0,
          row_type: 'unpaid_bills', property_name: prop,
          amount: unpaidByProperty.get(prop) || 0,
          synced_at: ts,
        });
      }

      // Rate limit between monthly calls
      if (m > 0) {
        await new Promise(resolve => setTimeout(resolve, 2200));
      }
    }

    if (allRecords.length === 0) {
      return { report: 'cash_flow', success: true, rowsProcessed: 0 };
    }

    // AppFolio leaves zero lines out of the report, and we skip zero values
    // above. So when a line drops to zero (a receipt re-dated into another
    // month, a fee netted out), nothing new is written for it and the
    // latest / day-of-month / month-end views keep showing its last
    // non-zero value. For every period we fetched, write an explicit 0 for
    // each line the views still show as non-zero but this report no longer
    // has.
    const SUMMARY_TYPES = new Set(['total_income', 'total_expense', 'noi', 'net_other', 'cash_flow', 'unpaid_bills']);
    const keyOf = (r: any) => `${r.property_name}|${r.account_number ?? ''}|${r.account_name}|${r.period_start}`;
    const present = new Set(allRecords.map(keyOf));
    const zeroTs = new Date().toISOString();
    for (const p of fetchedPeriods) {
      for (let from = 0; ; from += 1000) {
        const { data: prev, error } = await supabase
          .from('af_cash_flow_latest')
          .select('period_start, period_end, account_name, account_path, account_depth, row_type, property_name, amount, account_type, account_number, parent_account')
          .eq('period_start', p)
          .neq('amount', 0)
          .range(from, from + 999);
        if (error) throw new Error(`zero-fill lookup ${p}: ${error.message}`);
        for (const r of prev || []) {
          if (SUMMARY_TYPES.has(r.row_type) || present.has(keyOf(r))) continue;
          allRecords.push({ ...r, amount: 0, synced_at: zeroTs });
        }
        if (!prev || prev.length < 1000) break;
      }
    }

    // Append-only snapshot history — each sync adds a new set of rows keyed
    // by synced_at. The af_cash_flow_latest view returns just the most recent
    // snapshot per (property, account, period_start) for the current UI, but
    // older rows stay around so we can answer "what did March look like on
    // March 15" retroactively. No more TRUNCATE.
    const batchSize = 100;
    for (let i = 0; i < allRecords.length; i += batchSize) {
      const batch = allRecords.slice(i, i + batchSize);
      const { error } = await supabase.from('af_cash_flow').insert(batch);
      if (error) throw new Error(JSON.stringify(error));
    }

    return { report: 'cash_flow', success: true, rowsProcessed: allRecords.length };
  } catch (error: any) {
    return { report: 'cash_flow', success: false, rowsProcessed: 0, error: error?.message || String(error) };
  }
}

// Reconstruct historical MTD snapshots for af_cash_flow by replaying AppFolio
// cash_flow_comparison with varying posted_on_to dates. For each target month
// and each snapshot day within that month, calls AppFolio, inserts rows with
// synced_at set to the simulated historical date, and moves on.
//
// Inserts happen AFTER EACH SNAPSHOT so a Supabase worker timeout or memory
// cap doesn't lose everything collected so far. Caller can also narrow scope
// via `offset` to spread work across multiple invocations.
//
// Invoked via GET ?report=cash_flow_backfill[&months=12][&offset=0][&days=7,14,21,28]
//   months  number of months to cover in this call (default 12)
//   offset  number of months back the NEWEST target should be (default 0 = current month)
//           window is [offset .. offset + months - 1] months back from today
//   days    CSV of days-of-month to snapshot (default 7,14,21,28)
async function backfillCashFlow(
  monthsBack: number,
  snapshotDays: number[],
  offset = 0,
): Promise<SyncResult> {
  try {
    const today = getTodayDate();
    const todayDate = new Date(today + 'T12:00:00Z');
    let snapshotsTaken = 0;
    let totalRowsInserted = 0;
    const errors: string[] = [];

    // Property ID -> name map + COA map (same as syncCashFlow)
    const { data: propDir } = await supabase
      .from('af_property_directory')
      .select('property_id, property_name');
    const propMap = new Map<number, string>();
    for (const p of (propDir || [])) {
      propMap.set(Number(p.property_id), p.property_name);
    }

    const { data: coaData } = await supabase
      .from('af_chart_of_accounts')
      .select('number, account_name, account_type, sub_accountof');
    const coaMap = new Map<string, { account_type: string; sub_accountof: string | null }>();
    for (const c of (coaData || [])) {
      if (c.number) coaMap.set(c.number, { account_type: c.account_type, sub_accountof: c.sub_accountof });
    }

    function classifyByCoA(acctNum: string): { rowType: string; accountType: string; parentAccount: string | null } {
      const coa = acctNum ? coaMap.get(acctNum) : null;
      if (coa) {
        const at = coa.account_type;
        let rowType = 'income';
        if (at === 'Income') rowType = 'income';
        else if (at === 'Expense') rowType = 'expense';
        else if (at === 'Other Income') rowType = 'other_income';
        else if (at === 'Other Expense') rowType = 'other_expense';
        else rowType = 'other';
        return { rowType, accountType: at, parentAccount: coa.sub_accountof };
      }
      if (acctNum) {
        const num = parseFloat(acctNum);
        if (num >= 4000 && num < 5000) return { rowType: 'income', accountType: 'Income', parentAccount: null };
        if (num >= 5000 && num < 7000) return { rowType: 'expense', accountType: 'Expense', parentAccount: null };
        if (num >= 7000 && num < 8000) return { rowType: 'other_income', accountType: 'Other Income', parentAccount: null };
        if (num >= 8000) return { rowType: 'other_expense', accountType: 'Other Expense', parentAccount: null };
      }
      return { rowType: 'income', accountType: 'Income', parentAccount: null };
    }

    // Iterate from oldest (offset + monthsBack - 1 months back) to newest (offset months back)
    for (let m = offset + monthsBack - 1; m >= offset; m--) {
      const monthDate = new Date(todayDate);
      monthDate.setUTCMonth(monthDate.getUTCMonth() - m);
      const year = monthDate.getUTCFullYear();
      const month = monthDate.getUTCMonth();
      const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
      const periodStart = `${year}-${String(month + 1).padStart(2, '0')}-01`;
      const periodEnd = `${year}-${String(month + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;

      // Snapshot days that actually exist in this month and aren't in the future
      const validDays = snapshotDays
        .filter(d => d <= lastDay)
        .map(d => `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`)
        .filter(ds => ds <= today);

      for (const snapshotDateStr of validDays) {
        let data: unknown[];
        try {
          data = await fetchAppFolioReport('cash_flow_comparison', {
            posted_on_from: periodStart,
            posted_on_to: snapshotDateStr,
          });
        } catch (err: any) {
          errors.push(`fetch ${snapshotDateStr}: ${err?.message}`);
          await new Promise(resolve => setTimeout(resolve, 2200));
          continue;
        }

        if (!data || data.length === 0) {
          await new Promise(resolve => setTimeout(resolve, 2200));
          continue;
        }

        // synced_at = snapshot date at 23:59:59 UTC so the "latest snapshot"
        // ordering picks it over earlier snapshot-day rows for the same month.
        const syncedAt = `${snapshotDateStr}T23:59:59.999Z`;
        const snapshotRecords: any[] = [];
        const incomeTotals = new Map<string, number>();
        const expenseTotals = new Map<string, number>();
        const otherTotals = new Map<string, number>();

        for (const row of data as any[]) {
          const accountName = (row.account_name || '').toString().trim();
          if (!accountName) continue;
          const accountNumber = (row.account_number || '').toString().trim();
          if (!accountNumber) continue;

          const { rowType, accountType, parentAccount } = classifyByCoA(accountNumber);

          function addToTotals(propName: string, val: number) {
            if (rowType === 'income') incomeTotals.set(propName, (incomeTotals.get(propName) || 0) + val);
            else if (rowType === 'expense') expenseTotals.set(propName, (expenseTotals.get(propName) || 0) + val);
            else otherTotals.set(propName, (otherTotals.get(propName) || 0) + val);
          }

          const baseRecord = {
            period_start: periodStart, period_end: periodEnd,
            account_name: accountName, account_path: parentAccount, account_depth: parentAccount ? 1 : 0,
            row_type: rowType, account_type: accountType, account_number: accountNumber,
            parent_account: parentAccount, synced_at: syncedAt,
          };

          const totalVal = row.total ? parseFloat(String(row.total).replace(/,/g, '')) : null;
          if (totalVal !== null && !isNaN(totalVal)) {
            snapshotRecords.push({ ...baseRecord, property_name: 'Total', amount: totalVal });
            addToTotals('Total', totalVal);
          }

          const properties = row.properties;
          if (Array.isArray(properties)) {
            for (const prop of properties) {
              const propId = Number(prop.id);
              const propName = propMap.get(propId) || `Property ${propId}`;
              const val = prop.value ? parseFloat(String(prop.value).replace(/,/g, '')) : null;
              if (val === null || isNaN(val) || val === 0) continue;

              snapshotRecords.push({ ...baseRecord, property_name: propName, amount: val });
              addToTotals(propName, val);
            }
          }
        }

        // Summary rows per property for THIS snapshot
        const allProps = new Set([...incomeTotals.keys(), ...expenseTotals.keys(), ...otherTotals.keys()]);
        for (const prop of allProps) {
          const income = incomeTotals.get(prop) || 0;
          const expense = expenseTotals.get(prop) || 0;
          const other = otherTotals.get(prop) || 0;
          const noi = income - expense;
          const cashFlow = noi + other;

          for (const sr of [
            { account_name: 'Total Operating Income', row_type: 'total_income', amount: income },
            { account_name: 'Total Operating Expense', row_type: 'total_expense', amount: expense },
            { account_name: 'NOI - Net Operating Income', row_type: 'noi', amount: noi },
            { account_name: 'Net Other Items', row_type: 'net_other', amount: other },
            { account_name: 'Cash Flow', row_type: 'cash_flow', amount: cashFlow },
          ]) {
            snapshotRecords.push({
              period_start: periodStart, period_end: periodEnd,
              account_name: sr.account_name, account_path: null, account_depth: 0,
              row_type: sr.row_type, property_name: prop, amount: sr.amount, synced_at: syncedAt,
            });
          }
        }

        // Insert THIS snapshot's rows now, then drop them from memory. Upsert
        // with ignoreDuplicates makes re-runs against the same snapshot days
        // idempotent (the unique key is period_start,account_name,property_name,synced_at).
        if (snapshotRecords.length > 0) {
          const batchSize = 200;
          for (let i = 0; i < snapshotRecords.length; i += batchSize) {
            const batch = snapshotRecords.slice(i, i + batchSize);
            const { error } = await supabase
              .from('af_cash_flow')
              .upsert(batch, {
                onConflict: 'period_start,account_name,property_name,synced_at',
                ignoreDuplicates: true,
              });
            if (error) {
              errors.push(`insert ${snapshotDateStr}: ${error.message || JSON.stringify(error)}`);
              break;
            }
          }
          totalRowsInserted += snapshotRecords.length;
        }

        snapshotsTaken++;
        console.log(`[backfill] ${snapshotDateStr}: ${snapshotRecords.length} rows inserted (snapshot ${snapshotsTaken})`);

        // Rate limit before next AppFolio call
        await new Promise(resolve => setTimeout(resolve, 2200));
      }
    }

    const summary = `${snapshotsTaken} snapshots, ${totalRowsInserted} rows inserted, window=[${offset}..${offset + monthsBack - 1}] months back${errors.length ? `, ${errors.length} errors` : ''}`;
    return {
      report: 'cash_flow_backfill',
      success: errors.length === 0,
      rowsProcessed: totalRowsInserted,
      error: errors.length > 0 ? `${summary}; first errors: ${errors.slice(0, 3).join(' | ')}` : summary,
    };
  } catch (error: any) {
    return { report: 'cash_flow_backfill', success: false, rowsProcessed: 0, error: error?.message || String(error) };
  }
}

// Helper function for Central Time
function getTodayDate(): string {
  const now = new Date();
  const centralOffset = -6 * 60;
  const utcOffset = now.getTimezoneOffset();
  const centralTime = new Date(now.getTime() + (utcOffset + centralOffset) * 60 * 1000);
  return centralTime.toISOString().split('T')[0];
}

Deno.serve(async (req: Request) => {
  try {
    const url = new URL(req.url);
    const reportParam = url.searchParams.get('report');

    const results: SyncResult[] = [];
    const delay = () => new Promise(resolve => setTimeout(resolve, 2200));
    
    if (!reportParam || reportParam === 'all') {
      console.log('Syncing all reports from AppFolio...');
      console.log('Today (Central):', getTodayDate());
      
      // Core reports (existing)
      results.push(await syncRentRoll()); await delay();
      results.push(await syncTenantTickler()); await delay();
      results.push(await syncRenewalSummary()); await delay();
      results.push(await syncShowings()); await delay();
      results.push(await syncRentalApplications()); await delay();
      results.push(await syncGuestCards()); await delay();
      results.push(await syncDelinquency()); await delay();
      
      // New reports
      results.push(await syncVendorDirectory()); await delay();
      results.push(await syncPropertyDirectory()); await delay();
      results.push(await syncOwnerDirectory()); await delay();
      results.push(await syncTenantLedger()); await delay();
      results.push(await syncIncomeRegister()); await delay();
      results.push(await syncLeaseHistory()); await delay();
      results.push(await syncOccupancySummary()); await delay();
      results.push(await syncChargeDetail()); await delay();
      results.push(await syncGeneralLedger()); await delay();
      results.push(await syncChartOfAccounts()); await delay();
      results.push(await syncBillDetail()); await delay();
      results.push(await syncTrialBalance()); await delay();
      results.push(await syncProspectSourceTracking()); await delay();
      results.push(await syncTenantDirectory()); await delay();
      results.push(await syncUnitDirectory()); await delay();
      results.push(await syncWorkOrders());
      // syncCashFlow is NOT in the 'all' bundle. It appends snapshot history
      // rows (no truncate), so running it every 15 min would multiply table
      // size by 96× per day. Invoked separately on a daily cron with
      // ?report=cash_flow.

    } else if (reportParam === 'core') {
      // Just the core reports for faster sync
      results.push(await syncRentRoll()); await delay();
      results.push(await syncTenantTickler()); await delay();
      results.push(await syncRenewalSummary()); await delay();
      results.push(await syncShowings()); await delay();
      results.push(await syncRentalApplications()); await delay();
      results.push(await syncGuestCards()); await delay();
      results.push(await syncDelinquency()); await delay();
      results.push(await syncTenantDirectory());
      
    } else if (reportParam === 'financial') {
      // Financial reports. syncCashFlow NOT included — it's append-only and
      // runs on its own daily cron via ?report=cash_flow.
      results.push(await syncTenantLedger()); await delay();
      results.push(await syncIncomeRegister()); await delay();
      results.push(await syncChargeDetail()); await delay();
      results.push(await syncGeneralLedger()); await delay();
      results.push(await syncChartOfAccounts()); await delay();
      results.push(await syncBillDetail()); await delay();
      results.push(await syncTrialBalance());

    } else {
      // Individual report sync
      const syncFunctions: Record<string, () => Promise<SyncResult>> = {
        'rent_roll': syncRentRoll,
        'tenant_tickler': syncTenantTickler,
        'renewal_summary': syncRenewalSummary,
        'showings': syncShowings,
        'rental_applications': syncRentalApplications,
        'guest_cards': syncGuestCards,
        'delinquency': syncDelinquency,
        'vendor_directory': syncVendorDirectory,
        'property_directory': syncPropertyDirectory,
        'tenant_ledger': syncTenantLedger,
        'income_register': syncIncomeRegister,
        'lease_history': syncLeaseHistory,
        'occupancy_summary': syncOccupancySummary,
        'charge_detail': syncChargeDetail,
        'general_ledger': syncGeneralLedger,
        'chart_of_accounts': syncChartOfAccounts,
        'bill_detail': syncBillDetail,
        'trial_balance': syncTrialBalance,
        'prospect_source_tracking': syncProspectSourceTracking,
        'tenant_directory': syncTenantDirectory,
        'unit_directory': syncUnitDirectory,
        'work_order': syncWorkOrders,
        'cash_flow': syncCashFlow,
        'owner_directory': syncOwnerDirectory
      };

      // One-off backfill mode: replay AppFolio for historical MTD snapshots.
      // Accepts ?months=3&offset=0&days=7,14,21,28. Default months=3 keeps a
      // single invocation inside the edge function resource budget; run
      // multiple times with increasing offset to cover 12+ months.
      if (reportParam === 'cash_flow_backfill') {
        const monthsBack = parseInt(url.searchParams.get('months') || '3', 10);
        const offset = parseInt(url.searchParams.get('offset') || '0', 10);
        const daysCsv = url.searchParams.get('days');
        const days = daysCsv
          ? daysCsv.split(',').map(d => parseInt(d.trim(), 10)).filter(d => d > 0 && d <= 31)
          : [7, 14, 21, 28];
        results.push(await backfillCashFlow(monthsBack, days, offset));
      } else {
        const syncFn = syncFunctions[reportParam];
        if (!syncFn) {
          return new Response(JSON.stringify({ error: `Unknown report: ${reportParam}` }), {
            status: 400,
            headers: { 'Content-Type': 'application/json' }
          });
        }
        results.push(await syncFn());
      }
    }
    
    const successCount = results.filter(r => r.success).length;
    const totalRows = results.reduce((sum, r) => sum + r.rowsProcessed, 0);

    // After bill_detail sync, match pending bills against AppFolio records
    const billDetailSynced = results.some(r => r.report === 'bill_detail' && r.success);
    if (billDetailSynced) {
      try {
        const { data: matches, error: matchErr } = await supabase.rpc('match_bills_to_appfolio');
        if (matchErr) {
          console.error('Bill matching error:', matchErr.message);
        } else if (matches && matches.length > 0) {
          const highConf = matches.filter((m: any) => m.confidence === 'high').length;
          const lowConf = matches.filter((m: any) => m.confidence === 'low').length;
          console.log(`Matched ${matches.length} bills to AppFolio (${highConf} auto-linked, ${lowConf} low confidence)`);
        }
      } catch (e: any) {
        console.error('Bill matching failed:', e?.message || String(e));
      }
    }

    return new Response(JSON.stringify({
      success: successCount === results.length,
      syncedAt: new Date().toISOString(),
      today: getTodayDate(),
      summary: {
        reportsProcessed: results.length,
        successfulReports: successCount,
        totalRowsProcessed: totalRows
      },
      results
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
    
  } catch (error) {
    console.error('Sync error:', error);
    return new Response(JSON.stringify({ 
      success: false, 
      error: String(error) 
    }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' }
    });
  }
});
