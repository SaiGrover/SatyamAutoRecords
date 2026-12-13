import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeAll, createClient, createInvoice, createOwner, expectDbError, rpc, rpcRows, type TestOwner } from './harness';
import { normalizeClientName } from '../../src/utils/normalizeClientName';

afterAll(closeAll);

describe('normalize_business_name()', () => {
  let owner: TestOwner;
  beforeAll(async () => {
    owner = await createOwner();
  });

  const cases: [string, string][] = [
    ['Sharma Auto Parts', 'sharma auto parts'],
    ['sharma auto parts', 'sharma auto parts'],
    ['SHARMA AUTO-PARTS', 'sharma auto parts'],
    ['  Sharma   Auto    Parts  ', 'sharma auto parts'],
    ['Sharma Auto Parts.', 'sharma auto parts'],
    ['Sharma, Auto Parts', 'sharma auto parts'],
    ['Sharma – Auto — Parts', 'sharma auto parts'],
    ['R.K. Auto Spare', 'rk auto spare'],
    ['Gupta & Sons', 'gupta and sons'],
    ["Singh's Traders", 'singhs traders'],
    ['M/s Agarwal (Auto) Parts', 'm s agarwal auto parts'],
    ['Ｓｈａｒｍａ Auto Parts', 'sharma auto parts'], // full-width Unicode letters
    ['...', ''],
  ];

  it.each(cases)('normalizes %j to %j', async (input, expected) => {
    expect(await rpc(owner.db, 'normalize_business_name', { p_name: input })).toBe(expected);
  });

  it.each(cases)('the TypeScript normalizer agrees with PostgreSQL for %j', async (input) => {
    expect(normalizeClientName(input)).toBe(await rpc(owner.db, 'normalize_business_name', { p_name: input }));
  });
});

describe('search_similar_clients()', () => {
  let owner: TestOwner;
  let sharmaId: string;

  beforeAll(async () => {
    owner = await createOwner();
    sharmaId = await createClient(owner, 'Sharma Auto Parts');
    await createClient(owner, 'Gupta Motors');
    await createClient(owner, 'R.K. Auto Spare');
    await createClient(owner, 'Singh Traders');
    await createClient(owner, 'Agarwal Auto Parts', { p_confirm_distinct: true });
  });

  const top = async (query: string) => (await rpcRows(owner.db, 'search_similar_clients', { p_query: query }))[0];

  it.each(['Sharma Auto Parts', 'sharma auto parts', 'SHARMA AUTO-PARTS', '  Sharma   Auto  Parts ', 'Sharma Auto Parts.'])(
    'treats %j as an exact match',
    async (query) => {
      const match = await top(query);
      expect(match.id).toBe(sharmaId);
      expect(match.match_type).toBe('exact');
    },
  );

  it.each([
    ['Shrama Auto Parts', 'transposed letters'],
    ['Sharma Auto Part', 'missing letter'],
    ['Sharma Autoparts', 'missing space'],
    ['Sharmaa Auto Parts', 'extra letter'],
    ['Auto Parts Sharma', 'different word order'],
    ['Sharma Auto Pats', 'character omission'],
  ])('flags %j (%s) as a high-confidence match that still needs confirmation', async (query) => {
    const match = await top(query);
    expect(match.id).toBe(sharmaId);
    expect(match.match_type).toBe('high');
  });

  it('offers partial input as possible matches, never as exact', async () => {
    const rows = await rpcRows(owner.db, 'search_similar_clients', { p_query: 'sharma' });
    expect(rows[0].id).toBe(sharmaId);
    expect(rows[0].match_type).toBe('medium');
  });

  it('never reports a similar but distinct business as an exact match', async () => {
    for (const query of ['Sharma Auto Spares', 'Verma Auto Parts', 'Sharma Tyre House', 'Agarwal Auto Part']) {
      const rows = await rpcRows(owner.db, 'search_similar_clients', { p_query: query });
      expect(rows.every((r) => r.match_type !== 'exact')).toBe(true);
    }
  });

  it('returns nothing confident for an unrelated name', async () => {
    const rows = await rpcRows(owner.db, 'search_similar_clients', { p_query: 'Bharat Lubricants' });
    expect(rows.filter((r) => r.match_type === 'exact' || r.match_type === 'high')).toHaveLength(0);
  });

  it('includes outstanding balance and last transaction date in suggestions', async () => {
    await createInvoice(owner, { clientId: sharmaId, amount: 2500, initialPayment: 500 });
    const match = await top('Sharma Auto Parts');
    expect(Number(match.outstanding)).toBe(2000);
    expect(match.last_transaction_date).not.toBeNull();
  });

  it('returns no rows for an empty query', async () => {
    expect(await rpcRows(owner.db, 'search_similar_clients', { p_query: '   ' })).toHaveLength(0);
  });
});

describe('create_client() duplicate protection', () => {
  let owner: TestOwner;
  let sharmaId: string;

  beforeAll(async () => {
    owner = await createOwner();
    sharmaId = await createClient(owner, 'Sharma Auto Parts');
  });

  it.each(['sharma auto parts', 'SHARMA AUTO-PARTS', ' Sharma  Auto Parts. '])(
    'rejects %j as an existing client, even when the caller insists it is distinct',
    async (name) => {
      const error = await expectDbError(createClient(owner, name, { p_confirm_distinct: true }));
      expect(error.detail).toBe('CLIENT_EXISTS');
      expect(error.hint).toBe(sharmaId);
    },
  );

  it('refuses a very similar name until the owner confirms it is a different business', async () => {
    const error = await expectDbError(createClient(owner, 'Shrama Auto Parts'));
    expect(error.detail).toBe('SIMILAR_CLIENT_EXISTS');
    expect(error.hint).toBe(sharmaId);

    const id = await createClient(owner, 'Shrama Auto Parts', { p_confirm_distinct: true });
    expect(id).not.toBe(sharmaId);
  });

  it('creates clearly different businesses without confirmation', async () => {
    expect(await createClient(owner, 'Gupta Motors')).toBeTruthy();
  });

  it('requires a business name', async () => {
    const error = await expectDbError(createClient(owner, '  .. '));
    expect(error.detail).toBe('VALIDATION');
  });

  it('records the opening balance as its own ledger entry', async () => {
    const id = await createClient(owner, 'Singh Traders', { p_opening_balance: 12500.5, p_opening_date: '2024-03-31' });
    const { rows } = await owner.db.query(`select amount, effective_date::text from public.opening_balances where client_id = $1`, [id]);
    expect(rows).toHaveLength(1);
    expect(Number(rows[0].amount)).toBe(12500.5);
    expect(rows[0].effective_date).toBe('2024-03-31');

    const summary = await rpc(owner.db, 'get_client_financial_summary', { p_client_id: id });
    expect(summary.opening_balance).toBe(12500.5);
    expect(summary.outstanding).toBe(12500.5);
    expect(summary.total_purchases).toBe(0);
  });

  it('rejects a negative opening balance', async () => {
    const error = await expectDbError(createClient(owner, 'Negative Motors', { p_opening_balance: -1 }));
    expect(error.detail).toBe('VALIDATION');
  });

  it('two simultaneous attempts to create the same client produce exactly one', async () => {
    const results = await Promise.allSettled([
      createClient(owner, 'Concurrent Auto Parts'),
      (async () => {
        const { sessionFor } = await import('./harness');
        const second = await sessionFor(owner.userId);
        return rpc(second, 'create_client', { p_client: { business_name: 'concurrent auto-parts' } });
      })(),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const { rows } = await owner.db.query(`select count(*)::int as n from public.clients where normalized_business_name = 'concurrent auto parts'`);
    expect(rows[0].n).toBe(1);
  });
});

describe('search by mobile number', () => {
  let owner: TestOwner;
  let other: TestOwner;
  let sharma: string;

  beforeAll(async () => {
    owner = await createOwner();
    other = await createOwner();
    sharma = await rpc<string>(owner.db, 'create_client', {
      p_client: { business_name: 'Sharma Auto Parts', phone: '98765 43210', whatsapp_number: '+91 99990 00111' },
    });
    await rpc<string>(owner.db, 'create_client', { p_client: { business_name: 'Gupta Motors', phone: '9811122233' } });
    await rpc<string>(other.db, 'create_client', { p_client: { business_name: 'Other Shop', phone: '9876543210' } });
  });

  const ids = async (db: TestOwner['db'], phone: string) =>
    (await db.query('select public.find_clients_by_phone($1) as id', [phone])).rows.map((r) => r.id);

  it('finds a client by full, partial or formatted number, including the WhatsApp number', async () => {
    expect(await ids(owner.db, '9876543210')).toEqual([sharma]);
    expect(await ids(owner.db, '+91 98765-43210')).toEqual([sharma]);
    expect(await ids(owner.db, '098765 43210')).toEqual([sharma]);
    expect(await ids(owner.db, '43210')).toEqual([sharma]);
    expect(await ids(owner.db, '9999000111')).toEqual([sharma]);
  });

  it('ignores text that is not a phone number and very short digit strings', async () => {
    expect(await ids(owner.db, 'sharma')).toEqual([]);
    expect(await ids(owner.db, '98')).toEqual([]);
    expect(await ids(owner.db, '0000000')).toEqual([]);
  });

  it('never returns another business\'s clients', async () => {
    expect(await ids(other.db, '9876543210')).toHaveLength(1);
    expect(await ids(other.db, '9876543210')).not.toContain(sharma);
  });

  it('lists the client in the picker search as an option, never as an exact match', async () => {
    const rows = await rpcRows<{ id: string; match_type: string }>(owner.db, 'search_similar_clients', { p_query: '98765 43210' });
    expect(rows.map((r) => r.id)).toEqual([sharma]);
    expect(rows[0].match_type).toBe('medium');
    const byName = await rpcRows<{ id: string; match_type: string }>(owner.db, 'search_similar_clients', { p_query: 'Sharma Auto Parts' });
    expect(byName[0]).toMatchObject({ id: sharma, match_type: 'exact' });
  });
});
